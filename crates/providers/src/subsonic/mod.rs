//! Navidrome / OpenSubsonic provider implementing `MusicProvider`.

mod browse;
pub mod client;
pub mod parser;
mod sync;

use crate::ProviderError;
use crate::browse_cache::{ProviderBrowseCache, compute_scope_hash};
use crate::model::{
    BrowseCategory, BrowsePage, BrowseSection, CatalogItem, CatalogItemKind, CollectionDetail,
    LimitationSeverity, ProviderAuthKind, ProviderAuthStatus, ProviderCapabilities,
    ProviderLimitation, ResolvedStream, SearchPage,
};
use crate::provider::MusicProvider;
use crate::shared::{
    MAX_SEARCH_OFFSET, join_sections, next_offset_cursor, parse_offset_cursor, share_overview,
    titles_as_suggestions, validate_self_hosted_url,
};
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

    /// The first songs, albums, artists and playlists of `query`, together at most `limit`.
    async fn search_every_kind(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<SearchPage, ProviderError> {
        let count = limit.to_string();
        // One after the other a slow server would double the wait.
        let catalogue = async {
            let counts = [
                ("query", query),
                ("songCount", &count),
                ("albumCount", &count),
                ("artistCount", &count),
            ];
            let body = self
                .client
                .get_json(&self.config, "search3.view", &counts)
                .await?;
            parser::parse_search3(&body, None)
        };
        // The other kinds are still worth showing when the playlists cannot be read.
        let playlists = async { self.matching_playlists(query).await.unwrap_or_default() };
        let (catalogue, playlists) = tokio::join!(catalogue, playlists);
        let mut items = catalogue?;
        items.extend(playlists);
        Ok(SearchPage {
            items: share_overview(items, limit),
            next_cursor: None,
        })
    }

    /// One page of songs, albums or artists.
    async fn search_catalogue(
        &self,
        query: &str,
        kind: CatalogItemKind,
        offset: usize,
        page_size: usize,
    ) -> Result<SearchPage, ProviderError> {
        let (row, count_key, offset_key) = match kind {
            CatalogItemKind::Track => ("song", "songCount", "songOffset"),
            CatalogItemKind::Album => ("album", "albumCount", "albumOffset"),
            CatalogItemKind::Artist => ("artist", "artistCount", "artistOffset"),
            CatalogItemKind::Playlist => return Ok(SearchPage::default()),
        };
        let size = page_size.to_string();
        let start = offset.to_string();
        // A count of 0 returns nothing of that kind.
        let count = |key: &str| if key == count_key { size.as_str() } else { "0" };
        let params = [
            ("query", query),
            ("songCount", count("songCount")),
            ("albumCount", count("albumCount")),
            ("artistCount", count("artistCount")),
            (offset_key, start.as_str()),
        ];
        let body = self
            .client
            .get_json(&self.config, "search3.view", &params)
            .await?;
        let mut items = parser::parse_search3(&body, Some(kind))?;
        items.truncate(page_size);
        let raw_count = parser::search3_row_count(&body, row);
        Ok(SearchPage {
            items,
            next_cursor: next_offset_cursor(offset, raw_count, page_size),
        })
    }

    /// One page of the playlists whose name matches. The server has no playlist search, so each
    /// page reads the whole list; a failure is an error, or a page would look like the end.
    async fn search_playlists(
        &self,
        query: &str,
        offset: usize,
        page_size: usize,
    ) -> Result<SearchPage, ProviderError> {
        let matches = self.matching_playlists(query).await?;
        // Every match is at hand, so unlike the server's pages a full last one has no successor.
        let end = offset + page_size;
        let next_cursor =
            (end < matches.len() && end <= MAX_SEARCH_OFFSET).then(|| end.to_string());
        Ok(SearchPage {
            items: matches.into_iter().skip(offset).take(page_size).collect(),
            next_cursor,
        })
    }

    async fn matching_playlists(&self, query: &str) -> Result<Vec<CatalogItem>, ProviderError> {
        let body = self
            .client
            .get_json(&self.config, "getPlaylists.view", &[])
            .await?;
        parser::parse_playlists_filtered(&body, &query.to_ascii_lowercase(), usize::MAX)
    }
}

#[async_trait]
impl MusicProvider for NavidromeProvider {
    fn origin_scope(&self) -> String {
        crate::shared::server_origin_scope(self.id(), &self.config.server_url)
    }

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
        cursor: Option<&str>,
    ) -> Result<SearchPage, ProviderError> {
        let offset = parse_offset_cursor(kind, cursor)?;
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(SearchPage::default());
        }
        let page_size = limit.clamp(1, 50);
        match kind {
            None => self.search_every_kind(trimmed, page_size).await,
            Some(CatalogItemKind::Playlist) => {
                self.search_playlists(trimmed, offset, page_size).await
            }
            Some(kind) => {
                self.search_catalogue(trimmed, kind, offset, page_size)
                    .await
            }
        }
    }

    /// Subsonic has no suggestion endpoint: a few names of each kind stand in. Playlists are left
    /// out, because finding them means reading the whole list at every pause in typing.
    async fn suggest(&self, query: &str) -> Result<Vec<String>, ProviderError> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let params = [
            ("query", trimmed),
            ("songCount", "4"),
            ("albumCount", "3"),
            ("artistCount", "3"),
        ];
        let body = self
            .client
            .get_json(&self.config, "search3.view", &params)
            .await?;
        Ok(titles_as_suggestions(parser::parse_search3(&body, None)?))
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

    async fn fetch_cover_bytes(&self, cover_id: &str) -> Result<(Vec<u8>, String), ProviderError> {
        self.client
            .get_bytes(
                &self.config,
                "getCoverArt.view",
                &[("id", cover_id), ("size", "512")],
            )
            .await
    }

    async fn get_user_library(&self) -> Result<BrowsePage, ProviderError> {
        self.load_user_library().await
    }

    async fn clear_stream_cache(&self) -> Result<u64, ProviderError> {
        self.browse_cache.clear();
        Ok(0)
    }
}
