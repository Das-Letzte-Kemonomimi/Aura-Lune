//! Streaming & self-hosted music providers (YouTube Music, Navidrome, and Jellyfin).

pub mod browse_cache;
mod category_covers;
pub mod error;
pub mod jellyfin;
pub mod model;
pub mod provider;
pub mod redirects;
pub mod shared;
pub mod subsonic;
pub mod sync;
pub mod youtube;

pub use error::ProviderError;
pub use jellyfin::{JellyfinConfig, JellyfinProvider};
pub use model::{
    BrowseCategory, BrowsePage, BrowseSection, CatalogItem, CatalogItemKind, CollectionDetail,
    LimitationSeverity, PROVIDER_COVER_URL_PREFIX, PROVIDER_URI_SCHEME, ProviderAuthKind,
    ProviderAuthStatus, ProviderCacheStats, ProviderCapabilities, ProviderLimitation,
    ProviderStatus, ProviderTrackMeta, ResolvedStream, SearchPage, SearchResults,
    build_logical_uri, build_provider_cover_url, decode_uri_segment, encode_uri_segment,
    format_provider_quality_label, parse_logical_uri,
};
pub use provider::MusicProvider;
pub use shared::{ProviderHttp, StreamUrlCache, parse_duration_text_ms, validate_self_hosted_url};
pub use subsonic::{NavidromeConfig, NavidromeProvider};
pub use sync::{ServerPlaylist, ServerSync, ServerTrackState};
pub use youtube::{YouTubeConfig, YouTubeMusicProvider};

use std::collections::HashMap;
use std::sync::Arc;

pub const DEFAULT_PROVIDER_ID: &str = "youtube";

/// Registry dispatching catalog/stream calls by provider ID without exposing concrete types.
pub struct ProviderRegistry {
    order: Vec<&'static str>,
    providers: HashMap<&'static str, Arc<dyn MusicProvider>>,
}

impl Default for ProviderRegistry {
    fn default() -> Self {
        Self::new()
    }
}

impl ProviderRegistry {
    pub fn new() -> Self {
        Self {
            order: Vec::new(),
            providers: HashMap::new(),
        }
    }

    /// Creates the default registry containing YouTube Music, Navidrome, and Jellyfin.
    pub fn with_defaults(
        yt_config: YouTubeConfig,
        nav_config: NavidromeConfig,
        jellyfin_config: JellyfinConfig,
    ) -> Self {
        Self::with_browse_cache(yt_config, nav_config, jellyfin_config, None, false)
    }

    /// Creates the default registry with persistent on-disk browse caching for all three providers.
    pub fn with_browse_cache(
        mut yt_config: YouTubeConfig,
        nav_config: NavidromeConfig,
        jellyfin_config: JellyfinConfig,
        browse_cache_dir: Option<std::path::PathBuf>,
        cache_enabled: bool,
    ) -> Self {
        if yt_config.browse_cache_dir.is_none() {
            yt_config.browse_cache_dir = browse_cache_dir.clone();
        }
        let mut registry = Self::new();
        registry.register(Arc::new(YouTubeMusicProvider::new(yt_config)));
        registry.register(Arc::new(NavidromeProvider::with_browse_cache(
            nav_config,
            browse_cache_dir.clone(),
            cache_enabled,
        )));
        registry.register(Arc::new(JellyfinProvider::with_browse_cache(
            jellyfin_config,
            browse_cache_dir,
            cache_enabled,
        )));
        registry
    }

    pub fn register(&mut self, provider: Arc<dyn MusicProvider>) {
        let id = provider.id();
        if !self.providers.contains_key(id) {
            self.order.push(id);
        }
        self.providers.insert(id, provider);
    }

    pub fn get(&self, provider_id: &str) -> Result<Arc<dyn MusicProvider>, ProviderError> {
        self.providers
            .get(provider_id.trim())
            .cloned()
            .ok_or_else(|| ProviderError::NotFound(format!("Unknown provider: {provider_id}")))
    }

    pub fn all_providers(&self) -> Vec<Arc<dyn MusicProvider>> {
        self.order
            .iter()
            .filter_map(|id| self.providers.get(id).cloned())
            .collect()
    }

    pub fn list_statuses(&self, active_provider_id: &str) -> Vec<ProviderStatus> {
        let all_ids: Vec<String> = self.order.iter().map(|id| (*id).to_string()).collect();
        self.list_statuses_with_enabled(active_provider_id, &all_ids)
    }

    pub fn list_statuses_with_enabled(
        &self,
        active_provider_id: &str,
        enabled_ids: &[String],
    ) -> Vec<ProviderStatus> {
        let is_enabled = |id: &str| enabled_ids.iter().any(|e| e == id);
        let active =
            if self.providers.contains_key(active_provider_id) && is_enabled(active_provider_id) {
                Some(active_provider_id)
            } else {
                self.order.iter().copied().find(|id| is_enabled(id))
            };
        self.order
            .iter()
            .filter_map(|id| self.providers.get(id))
            .map(|p| ProviderStatus {
                id: p.id().to_string(),
                display_name: p.display_name().to_string(),
                description: p.description().to_string(),
                is_default: p.id() == DEFAULT_PROVIDER_ID,
                is_active: active == Some(p.id()),
                is_enabled: is_enabled(p.id()),
                capabilities: p.capabilities(),
                auth_status: p.auth_status(),
                limitation: p.limitation(),
            })
            .collect()
    }
}
