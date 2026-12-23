//! YouTube Music provider implementing `MusicProvider` (Guest Mode default + optional Sign-In).

pub mod cache;
pub mod innertube;
pub mod paging;
pub mod parser;
pub mod quality;
pub mod ytdlp;

pub use cache::{
    cached_dir_stats, clear_cached_audio_dir, prune_audio_cache_to_budget, read_sidecar_meta,
    sanitize_cache_id, sidecar_meta_path, touch_cache_file, write_sidecar_meta,
    CachedProviderSidecar, CachedYouTubeSidecar, DEFAULT_MAX_CACHED_AUDIO_BYTES,
};
pub use quality::{StreamQuality, YTDLP_AUDIO_FORMAT};
pub use ytdlp::{
    classify_ytdlp_error, detect_ytdlp_tool_limitation, player_client_extractor_args,
    resolve_cached_local_stream, run_ytdlp_command, should_retry_with_default_client,
    DefaultYtDlpRunner, YtDlpRequest, YtDlpRunner, PRIMARY_PLAYER_CLIENT, TOOLS_SETTINGS_HINT,
};

use crate::browse_cache::{compute_scope_hash, BrowseDiskCache};
use crate::model::{
    encode_uri_segment, BrowseCategory, BrowseSection, CatalogItem, CatalogItemKind,
    CollectionDetail, ProviderAuthKind, ProviderAuthStatus, ProviderCapabilities,
    ProviderLimitation, ResolvedStream,
};
use crate::provider::MusicProvider;
use crate::shared::{
    hydrate_category_covers, now_epoch_ms, proxy_browse_section_covers, proxy_catalog_item_covers,
    proxy_cover_url_if_remote, read_bounded_image_response, resolve_cached_category_covers,
    ProviderHttp, StreamUrlCache,
};
use crate::ProviderError;
use async_trait::async_trait;
use innertube::{extract_sapisid, to_cookie_header, InnerTubeClient};
use metadata::net_guard::ensure_public_https_url;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, RwLock, Weak};
use std::time::Duration;
use ytdlp::run_ytdlp_download;

const STREAM_TTL_MS: u64 = 4 * 60 * 60 * 1000;
const CATEGORY_COVER_CONCURRENCY: usize = 6;
/// After this many primary-client failures in a row (each fixed by the default clients), the
/// provider skips the primary client until the cache is cleared or the app restarts. A signed-in
/// session or a YouTube change can break one client for every track; paying a failed run first on
/// each play would be slower than the default clients alone.
const PRIMARY_CLIENT_MAX_FAILURES: u32 = 3;

#[derive(Clone)]
pub struct YouTubeConfig {
    pub session_cookie: Option<String>,
    pub account_label: Option<String>,
    pub cookies_file_path: Option<PathBuf>,
    pub stream_cache_dir: Option<PathBuf>,
    pub browse_cache_dir: Option<PathBuf>,
    pub shared_innertube: Option<Arc<InnerTubeClient>>,
    pub ytdlp_runner: Option<Arc<dyn YtDlpRunner>>,
    pub tool_limitation: Option<ProviderLimitation>,
    pub cache_enabled: bool,
    pub cache_max_bytes: u64,
    /// Bitrate ceiling for new downloads; cached files below it are downloaded again.
    pub stream_quality: StreamQuality,
    /// Video ids of the tracks playing right now. Their cached files survive a prune, even with
    /// the cache off (budget 0), which otherwise deletes every file but the one just resolved.
    pub playing_ids: Option<PlayingIds>,
}

/// Returns the YouTube video ids that are playing now (see [`YouTubeConfig::playing_ids`]).
pub type PlayingIds = Arc<dyn Fn() -> Vec<String> + Send + Sync>;

impl Default for YouTubeConfig {
    fn default() -> Self {
        Self {
            session_cookie: None,
            account_label: None,
            cookies_file_path: None,
            stream_cache_dir: None,
            browse_cache_dir: None,
            shared_innertube: None,
            ytdlp_runner: None,
            tool_limitation: None,
            cache_enabled: true,
            cache_max_bytes: DEFAULT_MAX_CACHED_AUDIO_BYTES,
            playing_ids: None,
            stream_quality: StreamQuality::default(),
        }
    }
}

/// Runs file work in the stream cache directory on a blocking thread. `None` if it panicked.
async fn on_disk<T: Send + 'static>(
    dir: &Path,
    work: impl FnOnce(&Path) -> T + Send + 'static,
) -> Option<T> {
    let dir = dir.to_path_buf();
    tokio::task::spawn_blocking(move || work(&dir)).await.ok()
}

async fn read_sidecar(dir: &Path, external_id: &str) -> Option<CachedProviderSidecar> {
    let id = external_id.to_string();
    on_disk(dir, move |dir| cache::read_sidecar_meta(dir, &id))
        .await
        .flatten()
}

pub struct YouTubeMusicProvider {
    config: YouTubeConfig,
    innertube: Arc<InnerTubeClient>,
    cover_http: ProviderHttp,
    stream_cache: StreamUrlCache,
    browse_cache: BrowseDiskCache,
    fallback_clients: RwLock<HashSet<String>>,
    primary_client_failures: AtomicU32,
    category_covers: Arc<RwLock<HashMap<String, String>>>,
    known_cover_urls: RwLock<HashMap<String, String>>,
    in_flight_downloads: Arc<tokio::sync::Mutex<HashMap<String, Weak<tokio::sync::Mutex<()>>>>>,
}

impl YouTubeMusicProvider {
    pub fn new(config: YouTubeConfig) -> Self {
        let innertube = config
            .shared_innertube
            .clone()
            .unwrap_or_else(|| Arc::new(InnerTubeClient::new()));
        let auth_scope = if config
            .session_cookie
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
        {
            config.account_label.as_deref().unwrap_or("signed-in")
        } else {
            "guest"
        };
        let scope_hash = compute_scope_hash(&["youtube", auth_scope]);
        let browse_cache = BrowseDiskCache::new(
            config.browse_cache_dir.as_deref(),
            "youtube",
            scope_hash,
            config.cache_enabled,
        );
        Self {
            config,
            innertube,
            cover_http: ProviderHttp::new(Duration::from_secs(12), None),
            stream_cache: StreamUrlCache::new(),
            browse_cache,
            fallback_clients: RwLock::new(HashSet::new()),
            primary_client_failures: AtomicU32::new(0),
            category_covers: Arc::new(RwLock::new(HashMap::new())),
            known_cover_urls: RwLock::new(HashMap::new()),
            in_flight_downloads: Arc::new(tokio::sync::Mutex::new(HashMap::new())),
        }
    }

    /// The first page of an album, playlist or artist, with covers still pointing at YouTube, and
    /// the token for the rest of a long playlist.
    async fn first_collection_page(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
        params: Option<&str>,
    ) -> Result<(CollectionDetail, Option<String>), ProviderError> {
        let browse_id = match kind {
            CatalogItemKind::Playlist if !external_id.starts_with("VL") => {
                format!("VL{external_id}")
            }
            CatalogItemKind::Track => {
                return Err(ProviderError::Validation(
                    "A track cannot be opened as a collection.".to_string(),
                ));
            }
            _ => external_id.to_string(),
        };
        let mut payload = json!({ "browseId": browse_id });
        if let Some(p) = params.filter(|s| !s.is_empty()) {
            payload["params"] = serde_json::Value::String(p.to_string());
        }
        let body = self
            .innertube
            .post_ytm("browse", payload, self.cookie_opt())
            .await?;
        Ok((
            parser::parse_collection_detail(&body, kind, external_id),
            parser::parse_playlist_continuation_token(&body),
        ))
    }

    fn record_items_covers(&self, items: &[CatalogItem]) {
        let Ok(mut map) = self.known_cover_urls.write() else {
            return;
        };
        if map.len() > 2048 {
            let remove_keys: Vec<String> = map.keys().take(map.len() / 2).cloned().collect();
            for k in remove_keys {
                map.remove(&k);
            }
        }
        for item in items {
            if let Some(ref url) = item.cover_url {
                if url.starts_with("https://") {
                    map.insert(item.id.clone(), url.clone());
                }
            }
        }
    }

    /// The configured stream cache directory. There is no fallback under `/tmp`: a shared,
    /// predictable directory is not somewhere to put downloaded files.
    async fn effective_cache_dir(&self) -> Result<PathBuf, ProviderError> {
        let dir = self.config.stream_cache_dir.clone().ok_or_else(|| {
            ProviderError::Internal("The YouTube stream cache directory is not configured.".into())
        })?;
        on_disk(&dir, cache::sweep_stale_part_files_once).await;
        Ok(dir)
    }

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

    fn cookie_opt(&self) -> Option<&str> {
        self.config
            .session_cookie
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }

    /// Verifies an imported Google/YouTube cookie by calling `account/account_menu`.
    pub async fn verify_cookie(&self, raw_cookie: &str) -> Result<String, ProviderError> {
        let header = to_cookie_header(raw_cookie);
        if header.is_empty() || extract_sapisid(&header).is_none() {
            return Err(ProviderError::Validation(
                "Cookie must come from an active music.youtube.com session (missing SAPISID / __Secure-3PAPISID).".to_string(),
            ));
        }
        let body = self
            .innertube
            .post_ytm("account/account_menu", json!({}), Some(&header))
            .await?;
        let label = parser::parse_account_name(&body).ok_or_else(|| {
            ProviderError::Auth(
                "YouTube Music did not recognize an active signed-in session from these cookies."
                    .to_string(),
            )
        })?;
        Ok(label)
    }
}

fn search_filter_params(kind: Option<CatalogItemKind>) -> Option<&'static str> {
    match kind {
        None => None,
        Some(CatalogItemKind::Track) => Some("EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D"),
        Some(CatalogItemKind::Album) => Some("EgWKAQIYAWoKEAMQBBAJEAoQBQ%3D%3D"),
        Some(CatalogItemKind::Artist) => Some("EgWKAQIgAWoKEAMQBBAJEAoQBQ%3D%3D"),
        Some(CatalogItemKind::Playlist) => Some("EgWKAQIoAWoKEAMQBBAJEAoQBQ%3D%3D"),
    }
}

#[async_trait]
impl MusicProvider for YouTubeMusicProvider {
    fn id(&self) -> &'static str {
        "youtube"
    }

    fn display_name(&self) -> &'static str {
        "YouTube Music"
    }

    fn description(&self) -> &'static str {
        "Free streaming with Guest mode by default; optional sign-in for personal libraries."
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            supports_guest: true,
            supports_sign_in: true,
            requires_account: false,
            supports_browse: true,
            supports_collections: true,
            supports_user_library: true,
            supports_seek: true,
            auth_kinds: vec![ProviderAuthKind::Guest, ProviderAuthKind::CookieSession],
        }
    }

    fn auth_status(&self) -> ProviderAuthStatus {
        if self.cookie_opt().is_some() {
            ProviderAuthStatus::SignedIn {
                account_label: self
                    .config
                    .account_label
                    .clone()
                    .unwrap_or_else(|| "YouTube Account".to_string()),
            }
        } else {
            ProviderAuthStatus::Guest {
                label: "youtube-guest".to_string(),
            }
        }
    }

    fn limitation(&self) -> Option<ProviderLimitation> {
        self.config.tool_limitation.clone()
    }

    async fn search(
        &self,
        query: &str,
        kind: Option<CatalogItemKind>,
        limit: usize,
    ) -> Result<Vec<CatalogItem>, ProviderError> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let limit = limit.clamp(1, 50);
        let mut payload = json!({ "query": trimmed });
        if let Some(params) = search_filter_params(kind) {
            payload["params"] = serde_json::Value::String(params.to_string());
        }

        let ytm_res = self
            .innertube
            .post_ytm("search", payload, self.cookie_opt())
            .await;
        let mut items = match &ytm_res {
            Ok(body) => parser::parse_search_response(body, limit),
            Err(err @ ProviderError::Auth(_)) => return Err(ProviderError::Auth(err.to_string())),
            Err(_) => Vec::new(),
        };

        if items.is_empty() {
            match self
                .innertube
                .post_web_search(trimmed, self.cookie_opt())
                .await
            {
                Ok(web_body) => items = parser::parse_search_response(&web_body, limit),
                Err(web_err) => {
                    ytm_res?;
                    return Err(web_err);
                }
            }
        }

        if let Some(target_kind) = kind {
            items.retain(|i| i.kind == target_kind);
        }
        items.truncate(limit);
        self.record_items_covers(&items);
        proxy_catalog_item_covers("youtube", &mut items);
        Ok(items)
    }

    async fn resolve_stream(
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

    async fn invalidate_stream(&self, kind: CatalogItemKind, external_id: &str) {
        if kind != CatalogItemKind::Track {
            return;
        }
        self.stream_cache.invalidate(external_id);
        let safe_id = sanitize_cache_id(external_id);
        if let Ok(dir) = self.effective_cache_dir().await {
            on_disk(&dir, move |dir| {
                cache::remove_cached_audio_files(dir, &safe_id);
            })
            .await;
        }
        if let Ok(mut guard) = self.fallback_clients.write() {
            guard.insert(external_id.to_string());
        }
    }

    async fn cached_audio_path(&self, external_id: &str) -> Option<PathBuf> {
        let safe_id = sanitize_cache_id(external_id);
        let dir = self.effective_cache_dir().await.ok()?;
        on_disk(&dir, move |dir| {
            cache::find_cached_audio_file(dir, &safe_id)
        })
        .await
        .flatten()
    }

    async fn browse_categories(&self) -> Result<Vec<BrowseCategory>, ProviderError> {
        if let Some(mut cached) = self.browse_cache.load_fresh_categories() {
            hydrate_category_covers(&self.category_covers, Some(&self.browse_cache), &mut cached);
            return Ok(cached);
        }
        let body = self
            .innertube
            .post_ytm(
                "browse",
                json!({ "browseId": "FEmusic_moods_and_genres" }),
                self.cookie_opt(),
            )
            .await?;
        let mut categories = parser::parse_moods_and_genres(&body);
        for cat in &mut categories {
            cat.cover_url = proxy_cover_url_if_remote("youtube", cat.cover_url.take());
        }
        hydrate_category_covers(
            &self.category_covers,
            Some(&self.browse_cache),
            &mut categories,
        );
        self.browse_cache.save_categories(&mut categories);
        Ok(categories)
    }

    async fn resolve_category_covers(
        &self,
        categories: &[BrowseCategory],
    ) -> HashMap<String, String> {
        let innertube = Arc::clone(&self.innertube);
        let cookie = self.cookie_opt().map(str::to_string);
        resolve_cached_category_covers(
            &self.category_covers,
            Some(&self.browse_cache),
            categories,
            CATEGORY_COVER_CONCURRENCY,
            move |cat| {
                let innertube = Arc::clone(&innertube);
                let cookie = cookie.clone();
                async move {
                    let category_params = cat.params.as_deref().unwrap_or(&cat.id);
                    let res = innertube
                        .post_ytm(
                            "browse",
                            json!({
                                "browseId": "FEmusic_moods_and_genres_category",
                                "params": category_params,
                            }),
                            cookie.as_deref(),
                        )
                        .await;
                    let raw = res
                        .ok()
                        .and_then(|body| parser::parse_first_playlist_cover(&body));
                    proxy_cover_url_if_remote("youtube", raw)
                }
            },
        )
        .await
    }

    async fn browse_category_items(
        &self,
        category_id: &str,
        params: Option<&str>,
    ) -> Result<Vec<BrowseSection>, ProviderError> {
        let cache_key = params.unwrap_or(category_id);
        if let Some(cached) = self.browse_cache.load_fresh_category_sections(cache_key) {
            return Ok(cached);
        }
        let body = self
            .innertube
            .post_ytm(
                "browse",
                json!({
                    "browseId": "FEmusic_moods_and_genres_category",
                    "params": cache_key,
                }),
                self.cookie_opt(),
            )
            .await?;
        let mut sections = parser::parse_category_sections(&body);
        for sec in &mut sections {
            self.record_items_covers(&sec.items);
        }
        proxy_browse_section_covers("youtube", &mut sections);
        self.browse_cache
            .save_category_sections(cache_key, &sections);
        Ok(sections)
    }

    async fn get_collection_tracks(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
        params: Option<&str>,
    ) -> Result<CollectionDetail, ProviderError> {
        let (mut detail, next_token) = self
            .first_collection_page(kind, external_id, params)
            .await?;
        paging::append_remaining_pages(&mut detail, next_token, |token| {
            self.innertube.post_ytm(
                "browse",
                json!({ "continuation": token }),
                self.cookie_opt(),
            )
        })
        .await;
        self.record_items_covers(&detail.tracks);
        detail.cover_url = proxy_cover_url_if_remote("youtube", detail.cover_url.take());
        proxy_catalog_item_covers("youtube", &mut detail.tracks);
        Ok(detail)
    }

    async fn get_track_info(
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
        if self.config.cache_enabled {
            if let Some(sidecar) = read_sidecar(&cache_dir, external_id).await {
                if let Some(title) = sidecar.title.clone() {
                    if let Some(ref c) = sidecar.cover_url {
                        if let Ok(mut map) = self.known_cover_urls.write() {
                            map.insert(external_id.to_string(), c.clone());
                        }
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
            }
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

    async fn fetch_cover_bytes(&self, cover_id: &str) -> Result<(Vec<u8>, String), ProviderError> {
        let trimmed = cover_id.trim();
        let target_url = if trimmed.starts_with("https://") {
            trimmed.to_string()
        } else {
            let mem_hit = self
                .known_cover_urls
                .read()
                .ok()
                .and_then(|m| m.get(trimmed).cloned());
            let known = match mem_hit {
                Some(url) => Some(url),
                None => match self.effective_cache_dir().await {
                    Ok(dir) => read_sidecar(&dir, trimmed).await.and_then(|s| s.cover_url),
                    Err(_) => None,
                },
            };
            let info_hit = if let Some(url) = known {
                Some(url)
            } else {
                self.get_track_info(CatalogItemKind::Track, trimmed)
                    .await
                    .ok()
                    .and_then(|i| i.cover_url)
            };
            info_hit.unwrap_or_else(|| {
                format!(
                    "https://i.ytimg.com/vi/{}/hqdefault.jpg",
                    sanitize_cache_id(trimmed)
                )
            })
        };
        ensure_public_https_url(&target_url).await.map_err(|e| {
            ProviderError::Validation(format!("Invalid YouTube cover image URL: {e}"))
        })?;
        let resp = self
            .cover_http
            .send(self.cover_http.client().get(&target_url))
            .await?;
        read_bounded_image_response(resp, "YouTube").await
    }

    async fn get_user_library(&self) -> Result<Vec<BrowseSection>, ProviderError> {
        let Some(cookie) = self.cookie_opt() else {
            return Ok(Vec::new());
        };
        if let Some(cached) = self.browse_cache.load_fresh_user_library() {
            return Ok(cached);
        }
        let landing = self
            .innertube
            .post_ytm(
                "browse",
                json!({ "browseId": "FEmusic_library_landing" }),
                Some(cookie),
            )
            .await;
        let mut sections = match &landing {
            Ok(body) => parser::parse_category_sections(body),
            Err(err @ ProviderError::Auth(_)) => return Err(ProviderError::Auth(err.to_string())),
            Err(_) => Vec::new(),
        };
        if sections.is_empty() {
            let playlists_body = self
                .innertube
                .post_ytm(
                    "browse",
                    json!({ "browseId": "FEmusic_liked_playlists" }),
                    Some(cookie),
                )
                .await;
            sections = match playlists_body {
                Ok(body) => parser::parse_category_sections(&body),
                Err(err) => {
                    return match landing {
                        Err(landing_err) => Err(landing_err),
                        Ok(_) => Err(err),
                    };
                }
            };
        }
        for sec in &mut sections {
            self.record_items_covers(&sec.items);
        }
        proxy_browse_section_covers("youtube", &mut sections);
        self.browse_cache.save_user_library(&sections);
        Ok(sections)
    }

    async fn clear_stream_cache(&self) -> Result<u64, ProviderError> {
        self.stream_cache.clear();
        self.browse_cache.clear();
        if let Ok(mut guard) = self.category_covers.write() {
            guard.clear();
        }
        if let Ok(mut guard) = self.fallback_clients.write() {
            guard.clear();
        }
        self.primary_client_failures.store(0, Ordering::Relaxed);
        let cache_dir = self.effective_cache_dir().await?;
        Ok(
            tokio::task::spawn_blocking(move || clear_cached_audio_dir(&cache_dir))
                .await
                .unwrap_or(0),
        )
    }
}
