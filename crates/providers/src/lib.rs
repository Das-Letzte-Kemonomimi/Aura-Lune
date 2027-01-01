//! Streaming & self-hosted music providers (YouTube Music, Navidrome, and Jellyfin).

#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

pub mod browse_cache;
mod category_covers;
pub mod error;
pub mod jellyfin;
mod json;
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

use std::sync::Arc;

pub const DEFAULT_PROVIDER_ID: &str = "youtube";

/// The providers in display order, without exposing their concrete types.
#[derive(Default)]
pub struct ProviderRegistry {
    providers: Vec<Arc<dyn MusicProvider>>,
}

impl ProviderRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    /// YouTube Music, Navidrome and Jellyfin. The browse cache of the servers is kept in
    /// `browse_cache_dir`; that of YouTube has its place in `yt_config`.
    pub fn with_browse_cache(
        yt_config: YouTubeConfig,
        nav_config: NavidromeConfig,
        jellyfin_config: JellyfinConfig,
        browse_cache_dir: Option<std::path::PathBuf>,
        cache_enabled: bool,
    ) -> Self {
        let dir = browse_cache_dir.as_deref();
        Self {
            providers: vec![
                Arc::new(YouTubeMusicProvider::new(yt_config)),
                Arc::new(NavidromeProvider::with_browse_cache(
                    nav_config,
                    dir,
                    cache_enabled,
                )),
                Arc::new(JellyfinProvider::with_browse_cache(
                    jellyfin_config,
                    dir,
                    cache_enabled,
                )),
            ],
        }
    }

    /// Adds a provider, or puts it in the place of the one with its id.
    pub fn register(&mut self, provider: Arc<dyn MusicProvider>) {
        let same_id = self.providers.iter_mut().find(|p| p.id() == provider.id());
        match same_id {
            Some(existing) => *existing = provider,
            None => self.providers.push(provider),
        }
    }

    pub fn get(&self, provider_id: &str) -> Result<Arc<dyn MusicProvider>, ProviderError> {
        self.providers
            .iter()
            .find(|p| p.id() == provider_id.trim())
            .cloned()
            .ok_or_else(|| ProviderError::NotFound(format!("Unknown provider: {provider_id}")))
    }

    pub fn all_providers(&self) -> Vec<Arc<dyn MusicProvider>> {
        self.providers.clone()
    }

    /// The providers as the settings show them. When the active one is not enabled, the first
    /// enabled one stands in.
    pub fn list_statuses_with_enabled(
        &self,
        active_provider_id: &str,
        enabled_ids: &[String],
    ) -> Vec<ProviderStatus> {
        let enabled: Vec<&str> = self
            .providers
            .iter()
            .map(|p| p.id())
            .filter(|id| enabled_ids.iter().any(|enabled| enabled == id))
            .collect();
        let active = enabled
            .iter()
            .find(|id| **id == active_provider_id)
            .or(enabled.first());
        self.providers
            .iter()
            .map(|p| ProviderStatus {
                id: p.id().to_string(),
                display_name: p.display_name().to_string(),
                description: p.description().to_string(),
                is_default: p.id() == DEFAULT_PROVIDER_ID,
                is_active: active == Some(&p.id()),
                is_enabled: enabled.contains(&p.id()),
                capabilities: p.capabilities(),
                auth_status: p.auth_status(),
                limitation: p.limitation(),
            })
            .collect()
    }
}
