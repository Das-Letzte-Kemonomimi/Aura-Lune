//! Fetches audio with yt-dlp and keeps it on disk and in memory.

use super::*;

const STREAM_TTL_MS: u64 = 4 * 60 * 60 * 1000;

/// After this many primary-client failures in a row (each fixed by the default clients), the
/// provider skips the primary client until the cache is cleared or the app restarts. A signed-in
/// session or a YouTube change can break one client for every track; paying a failed run first on
/// each play would be slower than the default clients alone.
const PRIMARY_CLIENT_MAX_FAILURES: u32 = 3;

/// Runs file work in the stream cache directory on a blocking thread. `None` if it panicked.
pub(super) async fn on_disk<T: Send + 'static>(
    dir: &Path,
    work: impl FnOnce(&Path) -> T + Send + 'static,
) -> Option<T> {
    let dir = dir.to_path_buf();
    tokio::task::spawn_blocking(move || work(&dir)).await.ok()
}

pub(super) async fn read_sidecar(dir: &Path, external_id: &str) -> Option<CachedProviderSidecar> {
    let id = external_id.to_string();
    on_disk(dir, move |dir| cache::read_sidecar_meta(dir, &id))
        .await
        .flatten()
}

impl YouTubeMusicProvider {
    /// Whether the primary player client failed often enough to be skipped (see
    /// [`PRIMARY_CLIENT_MAX_FAILURES`]).
    fn primary_client_disabled(&self) -> bool {
        self.primary_client_failures.load(Ordering::Relaxed) >= PRIMARY_CLIENT_MAX_FAILURES
    }

    async fn per_video_lock(&self, video_id: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut map = self.in_flight_downloads.lock().await;
        map.retain(|_, weak| weak.strong_count() > 0);
        if let Some(existing) = map.get(video_id).and_then(Weak::upgrade) {
            return existing;
        }
        let fresh = Arc::new(tokio::sync::Mutex::new(()));
        map.insert(video_id.to_string(), Arc::downgrade(&fresh));
        fresh
    }
}

impl YouTubeMusicProvider {
    pub(super) async fn download_stream(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<ResolvedStream, ProviderError> {
        let video_id = match kind {
            CatalogItemKind::Track => external_id.to_string(),
            CatalogItemKind::Album | CatalogItemKind::Playlist => {
                // Only the first track is needed, so the first page is enough.
                let (detail, _) = self.first_collection_page(kind, external_id, None).await?;
                detail
                    .tracks
                    .into_iter()
                    .next()
                    .ok_or_else(|| {
                        ProviderError::NotFound("No playable tracks found in collection.".into())
                    })?
                    .id
            }
            CatalogItemKind::Artist => {
                return Err(ProviderError::Validation(
                    "Open the artist to pick a track or album to play.".to_string(),
                ));
            }
        };

        let video_lock = self.per_video_lock(&video_id).await;
        let _singleflight = video_lock.lock().await;

        if let Some(cached) = self.stream_cache.get(&video_id) {
            // The memory cache only holds streams resolved at the current quality setting: a
            // setting change rebuilds the provider, and with it this cache.
            let file = reqwest::Url::parse(&cached.url)
                .ok()
                .and_then(|u| u.to_file_path().ok());
            let valid = match file {
                Some(path) => tokio::fs::metadata(path).await.is_ok_and(|m| m.is_file()),
                None => true,
            };
            if valid {
                return Ok(cached);
            }
            self.stream_cache.invalidate(&video_id);
        }

        let use_fallback_client = self.primary_client_disabled()
            || self
                .fallback_clients
                .read()
                .map(|guard| guard.contains(&video_id))
                .unwrap_or(false);

        let cache_dir = self.effective_cache_dir().await?;
        // Also with the cache turned off: the file may be the one playing now.
        if !use_fallback_client {
            let disk_id = video_id.clone();
            let quality = self.config.stream_quality;
            let found = on_disk(&cache_dir, move |dir| {
                resolve_cached_local_stream(dir, &disk_id, quality)
            })
            .await
            .flatten();
            if let Some(mut disk_stream) = found {
                disk_stream.expires_at_epoch_ms =
                    Some(now_epoch_ms().saturating_add(STREAM_TTL_MS));
                if self.config.cache_enabled {
                    self.stream_cache.insert(video_id, disk_stream.clone());
                }
                return Ok(disk_stream);
            }
        }

        let watch_url = format!(
            "https://music.youtube.com/watch?v={}",
            encode_uri_segment(&video_id)
        );
        let cookies_path = self
            .config
            .cookies_file_path
            .as_deref()
            .filter(|_| self.cookie_opt().is_some());

        let request = YtDlpRequest {
            video_id: &video_id,
            watch_url: &watch_url,
            cache_dir: &cache_dir,
            cookies_path,
            use_fallback_client,
            quality: self.config.stream_quality,
        };
        let mut resolved = match run_ytdlp_download(self.config.ytdlp_runner.as_deref(), &request)
            .await
        {
            Ok(stream) => {
                if !use_fallback_client {
                    self.primary_client_failures.store(0, Ordering::Relaxed);
                }
                stream
            }
            Err(err) if !use_fallback_client && should_retry_with_default_client(&err) => {
                tracing::info!(
                    video_id = video_id.as_str(),
                    error = %err,
                    "Primary YouTube client failed; retrying with yt-dlp default clients"
                );
                if let Ok(mut guard) = self.fallback_clients.write() {
                    guard.insert(video_id.clone());
                }
                let fallback_request = YtDlpRequest {
                    use_fallback_client: true,
                    ..request
                };
                let stream =
                    run_ytdlp_download(self.config.ytdlp_runner.as_deref(), &fallback_request)
                        .await?;
                // Count only failures the default clients fixed: those point at the primary client.
                let failures = self.primary_client_failures.fetch_add(1, Ordering::Relaxed) + 1;
                if failures == PRIMARY_CLIENT_MAX_FAILURES {
                    tracing::warn!(
                        failures,
                        "Primary YouTube client keeps failing; using yt-dlp default clients for this session"
                    );
                }
                stream
            }
            Err(err) => return Err(err),
        };
        resolved.expires_at_epoch_ms = Some(now_epoch_ms().saturating_add(STREAM_TTL_MS));
        let budget = if self.config.cache_enabled {
            self.config.cache_max_bytes
        } else {
            0
        };
        if let Some(ref lp) = resolved.local_path {
            let path = PathBuf::from(lp);
            let dir = cache_dir.clone();
            let cache_enabled = self.config.cache_enabled;
            let vid = video_id.clone();
            let playing = self
                .config
                .playing_ids
                .as_ref()
                .map(|ids| ids())
                .unwrap_or_default();
            let _ = tokio::task::spawn_blocking(move || {
                let mut keep = vec![path];
                keep.extend(
                    playing.iter().filter_map(|id| {
                        cache::find_cached_audio_file(&dir, &sanitize_cache_id(id))
                    }),
                );
                let keep_refs: Vec<&std::path::Path> = keep.iter().map(PathBuf::as_path).collect();
                cache::prune_audio_cache_to_budget(&dir, &keep_refs, budget);
                if !cache_enabled {
                    let _ = std::fs::remove_file(cache::sidecar_meta_path(
                        &dir,
                        &cache::sanitize_cache_id(&vid),
                    ));
                }
            })
            .await;
        }
        if self.config.cache_enabled {
            self.stream_cache.insert(video_id, resolved.clone());
        }
        Ok(resolved)
    }

    pub(super) async fn load_track_info(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<CatalogItem, ProviderError> {
        if kind != CatalogItemKind::Track {
            return Err(ProviderError::Validation(
                "Only track metadata lookup is supported.".to_string(),
            ));
        }
        let cache_dir = self.effective_cache_dir().await?;
        if self.config.cache_enabled
            && let Some(sidecar) = read_sidecar(&cache_dir, external_id).await
            && let Some(title) = sidecar.title.clone()
        {
            if let Some(ref c) = sidecar.cover_url
                && let Ok(mut map) = self.known_cover_urls.write()
            {
                map.insert(external_id.to_string(), c.clone());
            }
            return Ok(CatalogItem {
                id: external_id.to_string(),
                provider_id: "youtube".to_string(),
                kind: CatalogItemKind::Track,
                title,
                subtitle: sidecar.artist,
                album: sidecar.album,
                duration_ms: sidecar.duration_ms,
                cover_url: sidecar.cover_url,
                explicit: false,
                browse_params: None,
            });
        }
        let body = self
            .innertube
            .post_ytm(
                "player",
                json!({ "videoId": external_id }),
                self.cookie_opt(),
            )
            .await?;
        let item = parser::parse_player_track_info(&body, external_id).ok_or_else(|| {
            ProviderError::NotFound("Could not read track metadata from YouTube Music.".to_string())
        })?;
        self.record_items_covers(std::slice::from_ref(&item));
        if self.config.cache_enabled {
            let (id, item) = (external_id.to_string(), item.clone());
            on_disk(&cache_dir, move |dir| {
                let mut sidecar = cache::read_sidecar_meta(dir, &id).unwrap_or_default();
                sidecar.title = Some(item.title);
                sidecar.artist = item.subtitle.or(sidecar.artist);
                sidecar.album = item.album.or(sidecar.album);
                sidecar.duration_ms = item.duration_ms.or(sidecar.duration_ms);
                sidecar.cover_url = item.cover_url.or(sidecar.cover_url);
                cache::write_sidecar_meta(dir, &id, &sidecar);
            })
            .await;
        }
        Ok(item)
    }
}
