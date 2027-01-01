//! YouTube Music provider implementing `MusicProvider` (Guest Mode default + optional Sign-In).

mod browse;
pub mod cache;
mod config;
pub mod innertube;
pub mod paging;
pub mod parser;
pub use parser::PROVIDER_ID;
pub mod quality;
mod streams;
pub mod ytdlp;
mod ytdlp_meta;

use crate::ProviderError;
use crate::browse_cache::{ProviderBrowseCache, compute_scope_hash};
use crate::model::{
    BrowseCategory, BrowsePage, CatalogItem, CatalogItemKind, CollectionDetail, ProviderAuthKind,
    ProviderAuthStatus, ProviderCapabilities, ProviderLimitation, ResolvedStream, SearchPage,
    encode_uri_segment,
};
use crate::provider::MusicProvider;
use crate::shared::{
    MAX_SUGGESTIONS, ProviderHttp, StreamUrlCache, artist_is_not_playable, invalid_search_cursor,
    now_epoch_ms, original_cover_url, proxy_catalog_item_covers, proxy_cover_url_if_remote,
    read_bounded_image_response, require_track, track_is_no_collection,
};
use async_trait::async_trait;
pub use cache::{
    CachedProviderSidecar, DEFAULT_MAX_CACHED_AUDIO_BYTES, cached_dir_stats,
    clear_cached_audio_dir, prune_audio_cache_to_budget, read_sidecar_meta, sanitize_cache_id,
    sidecar_meta_path, touch_cache_file, write_sidecar_meta,
};
use innertube::{InnerTubeClient, extract_sapisid, to_cookie_header};
use metadata::net_guard::ensure_public_https_url;
use metadata::single_flight::SingleFlightLocks;
pub use quality::{StreamQuality, YTDLP_AUDIO_FORMAT};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Duration;
use ytdlp::run_ytdlp_download;
pub use ytdlp::{
    PRIMARY_PLAYER_CLIENT, TOOLS_SETTINGS_HINT, YtDlpRequest, YtDlpRunner, classify_ytdlp_error,
    detect_ytdlp_tool_limitation, player_client_extractor_args, resolve_cached_local_stream,
    run_ytdlp_command, should_retry_with_default_client,
};

pub use config::*;
use streams::{on_disk, read_sidecar};

pub struct YouTubeMusicProvider {
    config: YouTubeConfig,
    innertube: Arc<InnerTubeClient>,
    cover_http: ProviderHttp,
    stream_cache: StreamUrlCache,
    browse_cache: ProviderBrowseCache,
    fallback_clients: RwLock<HashSet<String>>,
    primary_client_failures: AtomicU32,
    known_cover_urls: RwLock<HashMap<String, String>>,
    /// One download per video at a time.
    downloads: SingleFlightLocks<String>,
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
        let browse_cache = ProviderBrowseCache::new(
            config.browse_cache_dir.as_deref(),
            "youtube",
            scope_hash,
            config.cache_enabled,
        );
        Self {
            config,
            innertube,
            cover_http: ProviderHttp::new_public(Duration::from_secs(12)),
            stream_cache: StreamUrlCache::new(),
            browse_cache,
            fallback_clients: RwLock::default(),
            primary_client_failures: AtomicU32::new(0),
            known_cover_urls: RwLock::default(),
            downloads: SingleFlightLocks::default(),
        }
    }

    fn record_items_covers(&self, items: &[CatalogItem]) {
        for item in items {
            if let Some(url) = item
                .cover_url
                .as_ref()
                .filter(|u| u.starts_with("https://"))
            {
                self.remember_cover_url(&item.id, url);
            }
        }
    }

    /// What every page of search results goes through before it leaves the provider.
    fn prepare_search_page(
        &self,
        mut page: SearchPage,
        kind: Option<CatalogItemKind>,
    ) -> SearchPage {
        if let Some(target_kind) = kind {
            page.items.retain(|item| item.kind == target_kind);
        }
        self.record_items_covers(&page.items);
        proxy_catalog_item_covers(PROVIDER_ID, &mut page.items);
        page
    }

    /// The only way into `known_cover_urls`, so the map never grows past its limit: when it is
    /// full, half of it goes before a new id is added.
    fn remember_cover_url(&self, id: &str, url: &str) {
        const MAX_KNOWN_COVER_URLS: usize = 2048;
        let Some(url) = original_cover_url(url) else {
            return;
        };
        let Ok(mut map) = self.known_cover_urls.write() else {
            return;
        };
        if map.len() >= MAX_KNOWN_COVER_URLS && !map.contains_key(id) {
            let mut is_odd = false;
            map.retain(|_, _| {
                is_odd = !is_odd;
                is_odd
            });
        }
        map.insert(id.to_string(), url);
    }

    /// Where the cover of `cover_id` can be downloaded from, best first.
    async fn cover_candidates(&self, cover_id: &str) -> Vec<String> {
        if cover_id.starts_with("https://") {
            return vec![cover_id.to_string()];
        }
        let known = self.known_cover_url(cover_id).await;
        let video_id = sanitize_cache_id(cover_id);
        // Every video has the last one, but it is 4:3 with black bars.
        let thumbnails = ["maxresdefault", "hqdefault"]
            .map(|name| format!("https://i.ytimg.com/vi/{video_id}/{name}.jpg"));
        let mut candidates: Vec<String> = known.into_iter().chain(thumbnails).collect();
        candidates.dedup();
        candidates
    }

    /// The cover seen earlier in a list, or else the one saved with the song, or else the one
    /// YouTube Music names now.
    async fn known_cover_url(&self, video_id: &str) -> Option<String> {
        let remembered = self.known_cover_urls.read().ok();
        if let Some(url) = remembered.and_then(|known| known.get(video_id).cloned()) {
            return Some(url);
        }
        if let Ok(dir) = self.effective_cache_dir().await
            && let Some(url) = read_sidecar(&dir, video_id)
                .await
                .and_then(|sidecar| sidecar.cover_url)
        {
            return Some(url);
        }
        let info = self.get_track_info(CatalogItemKind::Track, video_id).await;
        info.ok()?.cover_url
    }

    async fn download_cover(&self, url: &str) -> Result<(Vec<u8>, String), ProviderError> {
        ensure_public_https_url(url).await.map_err(|e| {
            ProviderError::Validation(format!("Invalid YouTube cover image URL: {e}"))
        })?;
        let resp = self
            .cover_http
            .send(self.cover_http.client()?.get(url))
            .await?;
        read_bounded_image_response(resp, "YouTube").await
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

    fn cookie_opt(&self) -> Option<&str> {
        self.config
            .session_cookie
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }

    /// Asks YouTube Music as the signed-in user, or as a guest.
    async fn post(&self, endpoint: &str, payload: Value) -> Result<Value, ProviderError> {
        self.innertube
            .post_ytm(endpoint, payload, self.cookie_opt())
            .await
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
        parser::parse_account_name(&body).ok_or_else(|| {
            ProviderError::Auth(
                "YouTube Music did not recognize an active signed-in session from these cookies."
                    .to_string(),
            )
        })
    }
}

/// Whether a cursor looks like a token YouTube Music issues. It comes back from the UI.
fn is_search_token(cursor: &str) -> bool {
    !cursor.is_empty()
        && cursor.len() <= 8192
        && cursor
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_%=.".contains(&byte))
}

fn search_filter_params(kind: CatalogItemKind) -> &'static str {
    match kind {
        CatalogItemKind::Track => "EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D",
        CatalogItemKind::Album => "EgWKAQIYAWoKEAMQBBAJEAoQBQ%3D%3D",
        CatalogItemKind::Artist => "EgWKAQIgAWoKEAMQBBAJEAoQBQ%3D%3D",
        CatalogItemKind::Playlist => "EgWKAQIoAWoKEAMQBBAJEAoQBQ%3D%3D",
    }
}

#[async_trait]
impl MusicProvider for YouTubeMusicProvider {
    fn id(&self) -> &'static str {
        PROVIDER_ID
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
        cursor: Option<&str>,
    ) -> Result<SearchPage, ProviderError> {
        if cursor.is_some_and(|token| kind.is_none() || !is_search_token(token)) {
            return Err(invalid_search_cursor());
        }
        let query = query.trim();
        if query.is_empty() {
            return Ok(SearchPage::default());
        }
        let limit = limit.clamp(1, 50);
        if let Some(token) = cursor {
            // No fallback here: it would add first-page results of another site to the list.
            let body = self
                .post("search", json!({ "continuation": token }))
                .await?;
            return Ok(self.prepare_search_page(parser::parse_search_page(&body), kind));
        }
        let mut payload = json!({ "query": query });
        if let Some(kind) = kind {
            payload["params"] = search_filter_params(kind).into();
        }

        let failure = match self.post("search", payload).await {
            Ok(body) => {
                // Under one kind the whole page is kept: the next one starts after it.
                let page_limit = if kind.is_some() { usize::MAX } else { limit };
                let items = parser::parse_search_response(&body, page_limit);
                if !items.is_empty() {
                    let next_cursor =
                        kind.and_then(|_| parser::parse_search_continuation_token(&body));
                    let page = SearchPage { items, next_cursor };
                    return Ok(self.prepare_search_page(page, kind));
                }
                None
            }
            Err(err @ ProviderError::Auth(_)) => return Err(err),
            Err(err) => Some(err),
        };
        let cookie = self.cookie_opt();
        let body = self
            .innertube
            .post_web_search(query, cookie)
            .await
            .map_err(|err| failure.unwrap_or(err))?;
        let page = SearchPage {
            items: parser::parse_search_response(&body, limit),
            next_cursor: None,
        };
        Ok(self.prepare_search_page(page, kind))
    }

    /// Asked for while the user types, so always as a guest: half-typed words stay out of the
    /// signed-in Google account.
    async fn suggest(&self, query: &str) -> Result<Vec<String>, ProviderError> {
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let payload = json!({ "input": query });
        let body = self
            .innertube
            .post_ytm("music/get_search_suggestions", payload, None)
            .await?;
        Ok(parser::parse_search_suggestions(&body, MAX_SUGGESTIONS))
    }

    async fn resolve_stream(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<ResolvedStream, ProviderError> {
        self.download_stream(kind, external_id).await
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
        self.load_categories().await
    }

    async fn resolve_category_covers(
        &self,
        categories: &[BrowseCategory],
    ) -> HashMap<String, String> {
        self.load_category_covers(categories).await
    }

    async fn browse_category_items(
        &self,
        category_id: &str,
        params: Option<&str>,
    ) -> Result<BrowsePage, ProviderError> {
        self.load_category_items(category_id, params).await
    }

    async fn get_collection_tracks(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
        params: Option<&str>,
    ) -> Result<CollectionDetail, ProviderError> {
        self.load_collection_tracks(kind, external_id, params).await
    }

    async fn get_track_info(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<CatalogItem, ProviderError> {
        self.load_track_info(kind, external_id).await
    }

    async fn fetch_cover_bytes(&self, cover_id: &str) -> Result<(Vec<u8>, String), ProviderError> {
        let mut failure = ProviderError::NotFound("This song has no cover.".to_string());
        for url in self.cover_candidates(cover_id.trim()).await {
            match self.download_cover(&url).await {
                Ok(cover) => return Ok(cover),
                // The others are on the same servers, so they would only take as long to fail.
                Err(e @ ProviderError::Network(_)) => return Err(e),
                Err(e) => failure = e,
            }
        }
        Err(failure)
    }

    async fn get_user_library(&self) -> Result<BrowsePage, ProviderError> {
        self.load_user_library().await
    }

    async fn clear_stream_cache(&self) -> Result<u64, ProviderError> {
        self.stream_cache.clear();
        self.browse_cache.clear();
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

#[cfg(test)]
#[path = "mod_test.rs"]
mod tests;
