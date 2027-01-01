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
    on_disk(dir, move |dir| read_sidecar_meta(dir, &id))
        .await
        .flatten()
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
                detail.first_song_id()?
            }
            CatalogItemKind::Artist => return Err(artist_is_not_playable()),
        };

        let video_lock = self.downloads.get(&video_id);
        let _singleflight = video_lock.lock().await;

        if let Some(cached) = self.remembered_stream(&video_id).await {
            return Ok(cached);
        }
        let cache_dir = self.effective_cache_dir().await?;
        // Also with the cache turned off: the file may be the one playing now. A file that failed to
        // play is not here any more: `invalidate_stream` deletes it.
        let disk_id = video_id.clone();
        let quality = self.config.stream_quality;
        let on_disk = on_disk(&cache_dir, move |dir| {
            resolve_cached_local_stream(dir, &disk_id, quality)
        });
        let mut stream = if let Some(stream) = on_disk.await.flatten() {
            stream
        } else {
            let stream = self.download(&video_id, &cache_dir).await?;
            self.prune_after_download(&cache_dir, &video_id, &stream)
                .await;
            stream
        };
        stream.expires_at_epoch_ms = Some(now_epoch_ms().saturating_add(STREAM_TTL_MS));
        if self.config.cache_enabled {
            self.stream_cache.insert(video_id, stream.clone());
        }
        Ok(stream)
    }

    /// The stream in memory, unless its file is gone. The memory cache only holds streams
    /// resolved at the current quality setting: a setting change rebuilds the provider, and with
    /// it this cache.
    async fn remembered_stream(&self, video_id: &str) -> Option<ResolvedStream> {
        let cached = self.stream_cache.get(video_id)?;
        let file = reqwest::Url::parse(&cached.url)
            .ok()
            .and_then(|url| url.to_file_path().ok());
        if let Some(path) = file
            && !tokio::fs::metadata(path).await.is_ok_and(|m| m.is_file())
        {
            self.stream_cache.invalidate(video_id);
            return None;
        }
        Some(cached)
    }

    /// Runs yt-dlp with the primary client, or else once more with the default ones.
    async fn download(
        &self,
        video_id: &str,
        cache_dir: &Path,
    ) -> Result<ResolvedStream, ProviderError> {
        let skip_primary = self.primary_client_failures.load(Ordering::Relaxed)
            >= PRIMARY_CLIENT_MAX_FAILURES
            || self
                .fallback_clients
                .read()
                .is_ok_and(|ids| ids.contains(video_id));
        let watch_url = format!(
            "https://music.youtube.com/watch?v={}",
            encode_uri_segment(video_id)
        );
        let cookies = self.config.cookies_file_path.as_deref();
        let request = YtDlpRequest {
            video_id,
            watch_url: &watch_url,
            cache_dir,
            cookies_path: cookies.filter(|_| self.cookie_opt().is_some()),
            use_fallback_client: skip_primary,
            quality: self.config.stream_quality,
        };
        let runner = self.config.ytdlp_runner.as_deref();
        let err = match run_ytdlp_download(runner, &request).await {
            Err(err) if !skip_primary && should_retry_with_default_client(&err) => err,
            result => {
                if !skip_primary && result.is_ok() {
                    self.primary_client_failures.store(0, Ordering::Relaxed);
                }
                return result;
            }
        };

        tracing::info!(
            video_id,
            error = %err,
            "Primary YouTube client failed; retrying with yt-dlp default clients"
        );
        if let Ok(mut ids) = self.fallback_clients.write() {
            ids.insert(video_id.to_string());
        }
        let fallback_request = YtDlpRequest {
            use_fallback_client: true,
            ..request
        };
        let stream = run_ytdlp_download(runner, &fallback_request).await?;
        // Count only failures the default clients fixed: those point at the primary client.
        let failures = self.primary_client_failures.fetch_add(1, Ordering::Relaxed) + 1;
        if failures == PRIMARY_CLIENT_MAX_FAILURES {
            tracing::warn!(
                failures,
                "Primary YouTube client keeps failing; using yt-dlp default clients for this session"
            );
        }
        Ok(stream)
    }

    /// Brings the cache back below its limit. The new file and the ones playing now stay.
    async fn prune_after_download(
        &self,
        cache_dir: &Path,
        video_id: &str,
        stream: &ResolvedStream,
    ) {
        let Some(new_file) = stream.local_path.as_ref().map(PathBuf::from) else {
            return;
        };
        let video_id = video_id.to_string();
        let playing = self.config.playing_ids.as_ref().map_or_default(|ids| ids());
        let cache_enabled = self.config.cache_enabled;
        let budget = if cache_enabled {
            self.config.cache_max_bytes
        } else {
            0
        };
        on_disk(cache_dir, move |dir| {
            let playing = playing
                .iter()
                .filter_map(|id| cache::find_cached_audio_file(dir, &sanitize_cache_id(id)));
            let keep: Vec<PathBuf> = std::iter::once(new_file).chain(playing).collect();
            let keep: Vec<&Path> = keep.iter().map(PathBuf::as_path).collect();
            prune_audio_cache_to_budget(dir, &keep, budget);
            if !cache_enabled {
                let sidecar = sidecar_meta_path(dir, &sanitize_cache_id(&video_id));
                let _ = std::fs::remove_file(sidecar);
            }
        })
        .await;
    }

    pub(super) async fn load_track_info(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<CatalogItem, ProviderError> {
        require_track(kind)?;
        let cache_dir = self.effective_cache_dir().await?;
        if self.config.cache_enabled
            && let Some(sidecar) = read_sidecar(&cache_dir, external_id).await
            && let Some(title) = sidecar.title
        {
            if let Some(cover) = &sidecar.cover_url {
                self.remember_cover_url(external_id, cover);
            }
            return Ok(CatalogItem {
                subtitle: sidecar.artist,
                album: sidecar.album,
                duration_ms: sidecar.duration_ms,
                cover_url: sidecar.cover_url,
                ..CatalogItem::new(PROVIDER_ID, CatalogItemKind::Track, external_id, title)
            });
        }
        let body = self
            .post("player", json!({ "videoId": external_id }))
            .await?;
        let item = parser::parse_player_track_info(&body, external_id).ok_or_else(|| {
            ProviderError::NotFound("Could not read track metadata from YouTube Music.".to_string())
        })?;
        self.record_items_covers(std::slice::from_ref(&item));
        if self.config.cache_enabled {
            let (id, item) = (external_id.to_string(), item.clone());
            on_disk(&cache_dir, move |dir| {
                cache::update_sidecar_meta(dir, &id, |known| CachedProviderSidecar {
                    title: Some(item.title),
                    artist: item.subtitle.or(known.artist),
                    album: item.album.or(known.album),
                    duration_ms: item.duration_ms.or(known.duration_ms),
                    cover_url: item.cover_url.or(known.cover_url),
                    ..known
                })
            })
            .await;
        }
        Ok(item)
    }
}
