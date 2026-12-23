//! Navidrome / OpenSubsonic provider implementing `MusicProvider`.

mod browse;
pub mod client;
pub mod parser;
mod sync;

use crate::ProviderError;
use crate::browse_cache::{ProviderBrowseCache, compute_scope_hash};
use crate::model::{
    BrowseCategory, BrowseSection, CatalogItem, CatalogItemKind, CollectionDetail,
    LimitationSeverity, ProviderAuthKind, ProviderAuthStatus, ProviderCapabilities,
    ProviderLimitation, ResolvedStream,
};
use crate::provider::MusicProvider;
use crate::shared::validate_self_hosted_url;
use async_trait::async_trait;
pub use client::{NavidromeConfig, SubsonicClient, compute_auth_token};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

pub struct NavidromeProvider {
    config: Arc<NavidromeConfig>,
    client: Arc<SubsonicClient>,
    browse_cache: ProviderBrowseCache,
}

impl NavidromeProvider {
    pub fn new(config: NavidromeConfig) -> Self {
        Self::with_browse_cache(config, None, false)
    }

    pub fn with_browse_cache(
        config: NavidromeConfig,
        browse_cache_dir: Option<PathBuf>,
        cache_enabled: bool,
    ) -> Self {
        let scope_hash = compute_scope_hash(&["navidrome", &config.server_url, &config.username]);
        let browse_cache = ProviderBrowseCache::new(
            browse_cache_dir.as_deref(),
            "navidrome",
            scope_hash,
            cache_enabled && config.is_configured(),
        );
        Self {
            config: Arc::new(config),
            client: Arc::new(SubsonicClient::new()),
            browse_cache,
        }
    }

    /// Validates the URL and pings the Navidrome server (`ping.view`).
    pub async fn verify_connection(&self) -> Result<(), ProviderError> {
        validate_self_hosted_url(&self.config.server_url)?;
        if self.config.username.trim().is_empty() || self.config.password.is_empty() {
            return Err(ProviderError::Validation(
                "Username and password must not be empty.".to_string(),
            ));
        }
        let body = self.client.get_json(&self.config, "ping.view", &[]).await?;
        parser::unwrap_subsonic_response(&body)?;
        Ok(())
    }
}

#[async_trait]
impl MusicProvider for NavidromeProvider {
    fn id(&self) -> &'static str {
        "navidrome"
    }

    fn display_name(&self) -> &'static str {
        "Navidrome"
    }

    fn description(&self) -> &'static str {
        "Self-hosted Subsonic / OpenSubsonic server with bit-perfect audio streaming."
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            supports_guest: false,
            supports_sign_in: true,
            requires_account: true,
            supports_browse: true,
            supports_collections: true,
            supports_user_library: true,
            supports_seek: true,
            auth_kinds: vec![ProviderAuthKind::ServerCredentials],
        }
    }

    fn auth_status(&self) -> ProviderAuthStatus {
        if self.config.is_configured() {
            let host_label = reqwest::Url::parse(self.config.server_url.trim())
                .ok()
                .and_then(|u| u.host_str().map(str::to_string))
                .unwrap_or_else(|| self.config.server_url.clone());
            ProviderAuthStatus::SignedIn {
                account_label: format!("{} @ {host_label}", self.config.username.trim()),
            }
        } else {
            ProviderAuthStatus::SignedOut
        }
    }

    fn server_sync(&self) -> Option<&dyn crate::sync::ServerSync> {
        Some(self)
    }

    fn limitation(&self) -> Option<ProviderLimitation> {
        if self.config.is_configured() {
            None
        } else {
            Some(ProviderLimitation {
                severity: LimitationSeverity::Info,
                summary: "Connect your own Navidrome or OpenSubsonic server URL and credentials."
                    .to_string(),
            })
        }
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
        let limit_str = limit.clamp(1, 50).to_string();
        let mut results = Vec::new();
        if kind != Some(CatalogItemKind::Playlist) {
            let body = self
                .client
                .get_json(
                    &self.config,
                    "search3.view",
                    &[
                        ("query", trimmed),
                        ("songCount", &limit_str),
                        ("albumCount", &limit_str),
                        ("artistCount", &limit_str),
                    ],
                )
                .await?;
            results.extend(parser::parse_search3(&body, kind)?);
        }
        if (kind.is_none() || kind == Some(CatalogItemKind::Playlist))
            && let Ok(pl_body) = self
                .client
                .get_json(&self.config, "getPlaylists.view", &[])
                .await
        {
            let q_lower = trimmed.to_ascii_lowercase();
            if let Ok(playlists) = parser::parse_playlists_filtered(&pl_body, &q_lower, limit) {
                results.extend(playlists);
            }
        }
        results.truncate(limit);
        Ok(results)
    }

    async fn resolve_stream(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<ResolvedStream, ProviderError> {
        let song_id = match kind {
            CatalogItemKind::Track => external_id.to_string(),
            CatalogItemKind::Album => {
                let detail = self
                    .get_collection_tracks(CatalogItemKind::Album, external_id, None)
                    .await?;
                detail
                    .tracks
                    .into_iter()
                    .next()
                    .ok_or_else(|| ProviderError::NotFound("Album has no playable tracks".into()))?
                    .id
            }
            CatalogItemKind::Playlist => {
                let detail = self
                    .get_collection_tracks(CatalogItemKind::Playlist, external_id, None)
                    .await?;
                detail
                    .tracks
                    .into_iter()
                    .next()
                    .ok_or_else(|| {
                        ProviderError::NotFound("Playlist has no playable tracks".into())
                    })?
                    .id
            }
            CatalogItemKind::Artist => {
                return Err(ProviderError::Validation(
                    "Open the artist to pick a track or album to play.".to_string(),
                ));
            }
        };

        let url = self.client.signed_url(
            &self.config,
            "stream.view",
            &[("id", &song_id), ("format", "raw")],
        )?;
        Ok(ResolvedStream {
            url,
            mime_type: None,
            bitrate_kbps: None,
            codec: None,
            sample_rate_hz: None,
            local_path: None,
            headers: Vec::new(),
            expires_at_epoch_ms: None,
            duration_ms: None,
            ..Default::default()
        })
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
        let body = self
            .client
            .get_json(&self.config, "getSong.view", &[("id", external_id)])
            .await?;
        let root = parser::unwrap_subsonic_response(&body)?;
        let song = root
            .get("song")
            .ok_or_else(|| ProviderError::NotFound("Song not found in Navidrome".to_string()))?;
        parser::parse_song(song)
            .ok_or_else(|| ProviderError::NotFound("Invalid song payload".to_string()))
    }

    async fn browse_categories(&self) -> Result<Vec<BrowseCategory>, ProviderError> {
        if let Some(mut cached) = self.browse_cache.load_fresh_categories() {
            self.browse_cache.fill_category_covers(&mut cached);
            return Ok(cached);
        }
        let body = self
            .client
            .get_json(&self.config, "getGenres.view", &[])
            .await?;
        let mut categories = parser::parse_genres_to_categories(&body)?;
        self.browse_cache.fill_category_covers(&mut categories);
        self.browse_cache.save_categories(&mut categories);
        Ok(categories)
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
    ) -> Result<Vec<BrowseSection>, ProviderError> {
        self.load_category_items(category_id, params).await
    }

    async fn get_collection_tracks(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
        _params: Option<&str>,
    ) -> Result<CollectionDetail, ProviderError> {
        self.load_collection_tracks(kind, external_id, _params)
            .await
    }

    async fn fetch_cover_bytes(&self, cover_id: &str) -> Result<(Vec<u8>, String), ProviderError> {
        self.client
            .get_bytes(
                &self.config,
                "getCoverArt.view",
                &[("id", cover_id), ("size", "512")],
            )
            .await
    }

    async fn get_user_library(&self) -> Result<Vec<BrowseSection>, ProviderError> {
        self.load_user_library().await
    }

    async fn clear_stream_cache(&self) -> Result<u64, ProviderError> {
        self.browse_cache.clear();
        Ok(0)
    }
}
