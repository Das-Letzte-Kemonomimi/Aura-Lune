//! Self-hosted Jellyfin media server provider implementing `MusicProvider`.

mod browse;
pub mod client;
pub mod parser;
mod sync;

use crate::ProviderError;
use crate::browse_cache::{ProviderBrowseCache, compute_scope_hash};
use crate::model::{
    BrowseCategory, BrowsePage, BrowseSection, CatalogItem, CatalogItemKind, CollectionDetail,
    LimitationSeverity, ProviderAuthKind, ProviderAuthStatus, ProviderCapabilities,
    ProviderLimitation, ResolvedStream, SearchPage, encode_uri_segment,
};
use crate::provider::MusicProvider;
use crate::shared::{
    join_sections, next_offset_cursor, parse_offset_cursor, share_overview, titles_as_suggestions,
};
use async_trait::async_trait;
pub use client::{JellyfinClient, JellyfinConfig};
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

pub struct JellyfinProvider {
    config: Arc<JellyfinConfig>,
    client: Arc<JellyfinClient>,
    browse_cache: ProviderBrowseCache,
}

impl JellyfinProvider {
    pub fn new(config: JellyfinConfig) -> Self {
        Self::with_browse_cache(config, None, false)
    }

    pub fn with_browse_cache(
        config: JellyfinConfig,
        browse_cache_dir: Option<PathBuf>,
        cache_enabled: bool,
    ) -> Self {
        let scope_hash = compute_scope_hash(&["jellyfin", &config.server_url, &config.user_id]);
        let browse_cache = ProviderBrowseCache::new(
            browse_cache_dir.as_deref(),
            "jellyfin",
            scope_hash,
            cache_enabled && config.is_configured(),
        );
        Self {
            config: Arc::new(config),
            client: Arc::new(JellyfinClient::new()),
            browse_cache,
        }
    }

    pub async fn authenticate(
        server_url: &str,
        username: &str,
        password: &str,
        device_id: &str,
    ) -> Result<(String, String), ProviderError> {
        let client = JellyfinClient::new();
        client
            .authenticate_by_name(server_url, username, password, device_id)
            .await
    }

    /// The matches of `query` among the `include_types`, from row `offset` on. May give more than
    /// one page.
    async fn search_items(
        &self,
        query: &str,
        include_types: &str,
        offset: usize,
        page_size: usize,
    ) -> Result<Value, ProviderError> {
        let start_index = offset.to_string();
        // Jellyfin 12 only looks at `Limit * 3` matches before it applies `StartIndex`, so the limit
        // grows with the offset, and the caller cuts the answer to the page.
        let limit = (offset + page_size).to_string();
        let uid = encode_uri_segment(self.config.user_id.trim());
        let params = [
            ("SearchTerm", query),
            ("Recursive", "true"),
            ("IncludeItemTypes", include_types),
            ("Fields", "PrimaryImageAspectRatio"),
            ("StartIndex", &start_index),
            ("Limit", &limit),
        ];
        self.client
            .get_json(&self.config, &format!("Users/{uid}/Items"), &params)
            .await
    }

    /// The first songs, albums, artists and playlists of `query`, together at most `limit`. Each
    /// kind is asked for on its own: in one list the songs would leave no room for the others.
    async fn search_every_kind(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<SearchPage, ProviderError> {
        let (songs, albums, artists, playlists) = tokio::join!(
            self.search_page(query, CatalogItemKind::Track, 0, limit),
            self.search_page(query, CatalogItemKind::Album, 0, limit),
            self.search_page(query, CatalogItemKind::Artist, 0, limit),
            self.search_page(query, CatalogItemKind::Playlist, 0, limit),
        );
        let answers = [songs, albums, artists, playlists];
        let mut items = Vec::new();
        let mut failure = None;
        let mut any_read = false;
        for answer in answers {
            match answer {
                Ok(page) => {
                    any_read = true;
                    items.extend(page.items);
                }
                Err(error) => failure = failure.or(Some(error)),
            }
        }
        // The other kinds are still worth showing when one cannot be read.
        if let Some(error) = failure.filter(|_| !any_read) {
            return Err(error);
        }
        Ok(SearchPage {
            items: share_overview(items, limit),
            next_cursor: None,
        })
    }

    /// One page of one kind.
    async fn search_page(
        &self,
        query: &str,
        kind: CatalogItemKind,
        offset: usize,
        page_size: usize,
    ) -> Result<SearchPage, ProviderError> {
        let include_types = match kind {
            CatalogItemKind::Track => "Audio",
            CatalogItemKind::Album => "MusicAlbum",
            CatalogItemKind::Artist => "MusicArtist",
            CatalogItemKind::Playlist => "Playlist",
        };
        let body = self
            .search_items(query, include_types, offset, page_size)
            .await?;
        let rows = parser::item_rows(&body);
        Ok(SearchPage {
            items: rows
                .iter()
                .take(page_size)
                .filter_map(parser::parse_item)
                .filter(|item| item.kind == kind)
                .collect(),
            next_cursor: next_offset_cursor(offset, rows.len(), page_size),
        })
    }
}

#[async_trait]
impl MusicProvider for JellyfinProvider {
    fn origin_scope(&self) -> String {
        crate::shared::server_origin_scope(self.id(), &self.config.server_url)
    }

    fn id(&self) -> &'static str {
        "jellyfin"
    }

    fn display_name(&self) -> &'static str {
        "Jellyfin"
    }

    fn description(&self) -> &'static str {
        "Self-hosted Jellyfin server with direct audio streaming and playlist libraries."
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
        crate::shared::server_auth_status(
            self.config.is_configured(),
            &self.config.server_url,
            &self.config.username,
        )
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
                summary: "Connect your own Jellyfin server URL and account credentials."
                    .to_string(),
            })
        }
    }

    async fn search(
        &self,
        query: &str,
        kind: Option<CatalogItemKind>,
        limit: usize,
        cursor: Option<&str>,
    ) -> Result<SearchPage, ProviderError> {
        let offset = parse_offset_cursor(kind, cursor)?;
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(SearchPage::default());
        }
        self.client.require_configured(&self.config)?;
        let page_size = limit.clamp(1, 50);
        match kind {
            None => self.search_every_kind(trimmed, page_size).await,
            Some(kind) => self.search_page(trimmed, kind, offset, page_size).await,
        }
    }

    /// The names of the first matches: the item search is the request known to work on every
    /// supported server.
    async fn suggest(&self, query: &str) -> Result<Vec<String>, ProviderError> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        self.client.require_configured(&self.config)?;
        let body = self
            .search_items(trimmed, "Audio,MusicAlbum,MusicArtist,Playlist", 0, 10)
            .await?;
        let mut items = parser::parse_items_array(&body);
        items.truncate(10);
        Ok(titles_as_suggestions(items))
    }

    async fn resolve_stream(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<ResolvedStream, ProviderError> {
        self.client.require_configured(&self.config)?;
        let song_id = match kind {
            CatalogItemKind::Track => external_id.to_string(),
            CatalogItemKind::Album | CatalogItemKind::Playlist => {
                let detail = self.get_collection_tracks(kind, external_id, None).await?;
                detail
                    .tracks
                    .into_iter()
                    .next()
                    .ok_or_else(|| {
                        ProviderError::NotFound("Collection has no playable tracks.".to_string())
                    })?
                    .id
            }
            CatalogItemKind::Artist => {
                return Err(ProviderError::Validation(
                    "Open the artist to pick a track or album to play.".to_string(),
                ));
            }
        };

        let sid = encode_uri_segment(&song_id);
        let url = self.client.build_url(
            &self.config,
            &format!("Audio/{sid}/stream"),
            &[("static", "true")],
        )?;
        Ok(ResolvedStream {
            url,
            mime_type: None,
            bitrate_kbps: None,
            codec: None,
            sample_rate_hz: None,
            local_path: None,
            headers: vec![(
                "X-Emby-Token".to_string(),
                self.config.access_token.trim().to_string(),
            )],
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
        self.client.require_configured(&self.config)?;
        if kind != CatalogItemKind::Track {
            return Err(ProviderError::Validation(
                "Only track metadata lookup is supported.".to_string(),
            ));
        }
        let uid = encode_uri_segment(self.config.user_id.trim());
        let eid = encode_uri_segment(external_id);
        let path = format!("Users/{uid}/Items/{eid}");
        let body = self.client.get_json(&self.config, &path, &[]).await?;
        parser::parse_item(&body)
            .ok_or_else(|| ProviderError::NotFound("Track not found in Jellyfin".to_string()))
    }

    async fn browse_categories(&self) -> Result<Vec<BrowseCategory>, ProviderError> {
        self.client.require_configured(&self.config)?;
        if let Some(mut cached) = self.browse_cache.load_fresh_categories() {
            self.browse_cache.fill_category_covers(&mut cached);
            return Ok(cached);
        }
        let body = self
            .client
            .get_json(
                &self.config,
                "MusicGenres",
                &[("UserId", self.config.user_id.trim())],
            )
            .await?;
        let mut categories = parser::parse_genres_to_categories(&body);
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
    ) -> Result<BrowsePage, ProviderError> {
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

    async fn get_user_library(&self) -> Result<BrowsePage, ProviderError> {
        self.load_user_library().await
    }

    async fn clear_stream_cache(&self) -> Result<u64, ProviderError> {
        self.browse_cache.clear();
        Ok(0)
    }

    async fn fetch_cover_bytes(&self, cover_id: &str) -> Result<(Vec<u8>, String), ProviderError> {
        let cid = encode_uri_segment(cover_id);
        self.client
            .get_bytes(
                &self.config,
                &format!("Items/{cid}/Images/Primary"),
                &[("maxWidth", "512"), ("quality", "90")],
            )
            .await
    }
}
