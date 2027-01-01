//! Navidrome / OpenSubsonic provider implementing `MusicProvider`.

pub mod client;
pub mod parser;
mod sync;

use crate::ProviderError;
use crate::browse_cache::{ProviderBrowseCache, SHELF_KEY_PREFIX, compute_scope_hash};
use crate::json::{rows, text};
use crate::model::{
    BrowseCategory, BrowsePage, BrowseSection, CatalogItem, CatalogItemKind, CollectionDetail,
    ProviderAuthStatus, ProviderCapabilities, ProviderLimitation, ResolvedStream, SearchPage,
    genre_of,
};
use crate::provider::MusicProvider;
use crate::shared::{
    MAX_SEARCH_OFFSET, join_sections, next_offset_cursor, parse_offset_cursor, playable_song_id,
    require_track, share_overview, titles_as_suggestions, validate_self_hosted_url,
};
use async_trait::async_trait;
pub use client::{NavidromeConfig, SubsonicClient, compute_auth_token};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

pub struct NavidromeProvider {
    client: Arc<SubsonicClient>,
    browse_cache: ProviderBrowseCache,
}

impl NavidromeProvider {
    pub fn new(config: NavidromeConfig) -> Self {
        Self::with_browse_cache(config, None, false)
    }

    pub fn with_browse_cache(
        config: NavidromeConfig,
        browse_cache_dir: Option<&Path>,
        cache_enabled: bool,
    ) -> Self {
        let browse_cache = ProviderBrowseCache::new(
            browse_cache_dir,
            "navidrome",
            compute_scope_hash(&["navidrome", &config.server_url, &config.username]),
            cache_enabled && config.is_configured(),
        );
        Self {
            client: Arc::new(SubsonicClient::new(config)),
            browse_cache,
        }
    }

    fn config(&self) -> &NavidromeConfig {
        &self.client.config
    }

    /// Validates the URL and pings the Navidrome server (`ping.view`).
    pub async fn verify_connection(&self) -> Result<(), ProviderError> {
        validate_self_hosted_url(&self.config().server_url)?;
        if !self.config().is_configured() {
            return Err(ProviderError::Validation(
                "Username and password must not be empty.".to_string(),
            ));
        }
        self.client.get("ping.view", &[]).await?;
        Ok(())
    }

    /// The first songs, albums, artists and playlists of `query`, together at most `limit`.
    async fn search_every_kind(
        &self,
        query: &str,
        limit: usize,
    ) -> Result<SearchPage, ProviderError> {
        let count = limit.to_string();
        let counts = [
            ("query", query),
            ("songCount", &count),
            ("albumCount", &count),
            ("artistCount", &count),
        ];
        // One after the other a slow server would double the wait.
        let (catalogue, playlists) = tokio::join!(
            self.client.get("search3.view", &counts),
            self.client.playlists_named(query),
        );
        let mut items = parser::parse_search3(&catalogue?);
        // The other kinds are still worth showing when the playlists cannot be read.
        items.extend(playlists.unwrap_or_default());
        Ok(SearchPage {
            items: share_overview(items, limit),
            next_cursor: None,
        })
    }

    /// One page of the songs, albums or artists, which `search3` calls `name`.
    async fn search_catalogue(
        &self,
        query: &str,
        (kind, name): (CatalogItemKind, &str),
        offset: usize,
        page_size: usize,
    ) -> Result<SearchPage, ProviderError> {
        let size = page_size.to_string();
        // A count of 0 returns nothing of that kind.
        let count = |other: &str| if other == name { size.as_str() } else { "0" };
        let params = [
            ("query", query),
            ("songCount", count("song")),
            ("albumCount", count("album")),
            ("artistCount", count("artist")),
            (&format!("{name}Offset"), &offset.to_string()),
        ];
        let response = self.client.get("search3.view", &params).await?;
        let found = &response["searchResult3"][name];
        let mut items = parser::parse_items(kind, found);
        items.truncate(page_size);
        Ok(SearchPage {
            items,
            next_cursor: next_offset_cursor(offset, rows(found).len(), page_size),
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
        let matches = self.client.playlists_named(query).await?;
        // Every match is at hand, so unlike the server's pages a full last one has no successor.
        let end = offset + page_size;
        let next_cursor =
            (end < matches.len() && end <= MAX_SEARCH_OFFSET).then(|| end.to_string());
        Ok(SearchPage {
            items: matches.into_iter().skip(offset).take(page_size).collect(),
            next_cursor,
        })
    }
}

#[async_trait]
impl MusicProvider for NavidromeProvider {
    fn origin_scope(&self) -> String {
        crate::shared::server_origin_scope(self.id(), &self.config().server_url)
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
        ProviderCapabilities::self_hosted()
    }

    fn auth_status(&self) -> ProviderAuthStatus {
        let config = self.config();
        crate::shared::server_auth_status(
            config.is_configured(),
            &config.server_url,
            &config.username,
        )
    }

    fn server_sync(&self) -> Option<&dyn crate::sync::ServerSync> {
        Some(self)
    }

    fn limitation(&self) -> Option<ProviderLimitation> {
        crate::shared::setup_hint(
            self.config().is_configured(),
            "Connect your own Navidrome or OpenSubsonic server URL and credentials.",
        )
    }

    async fn search(
        &self,
        query: &str,
        kind: Option<CatalogItemKind>,
        limit: usize,
        cursor: Option<&str>,
    ) -> Result<SearchPage, ProviderError> {
        let offset = parse_offset_cursor(kind, cursor)?;
        let query = query.trim();
        if query.is_empty() {
            return Ok(SearchPage::default());
        }
        let page_size = limit.clamp(1, 50);
        let name = match kind {
            None => return self.search_every_kind(query, page_size).await,
            Some(CatalogItemKind::Playlist) => {
                return self.search_playlists(query, offset, page_size).await;
            }
            Some(kind @ CatalogItemKind::Track) => (kind, "song"),
            Some(kind @ CatalogItemKind::Album) => (kind, "album"),
            Some(kind @ CatalogItemKind::Artist) => (kind, "artist"),
        };
        self.search_catalogue(query, name, offset, page_size).await
    }

    /// Subsonic has no suggestion endpoint: a few names of each kind stand in. Playlists are left
    /// out, because finding them means reading the whole list at every pause in typing.
    async fn suggest(&self, query: &str) -> Result<Vec<String>, ProviderError> {
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let params = [
            ("query", query),
            ("songCount", "4"),
            ("albumCount", "3"),
            ("artistCount", "3"),
        ];
        let response = self.client.get("search3.view", &params).await?;
        Ok(titles_as_suggestions(parser::parse_search3(&response)))
    }

    async fn resolve_stream(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<ResolvedStream, ProviderError> {
        let song_id = playable_song_id(self, kind, external_id).await?;
        let params = [("id", song_id.as_str()), ("format", "raw")];
        Ok(ResolvedStream {
            url: self.client.signed_url("stream.view", &params)?,
            ..Default::default()
        })
    }

    async fn get_track_info(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<CatalogItem, ProviderError> {
        require_track(kind)?;
        let response = self
            .client
            .get("getSong.view", &[("id", external_id)])
            .await?;
        parser::parse_item(CatalogItemKind::Track, &response["song"])
            .ok_or_else(|| ProviderError::NotFound("Song not found in Navidrome".to_string()))
    }

    async fn browse_categories(&self) -> Result<Vec<BrowseCategory>, ProviderError> {
        let fetch = async {
            let response = self.client.get("getGenres.view", &[]).await?;
            Ok(parser::parse_genres_to_categories(&response))
        };
        self.browse_cache.categories_or(fetch).await
    }

    async fn resolve_category_covers(
        &self,
        categories: &[BrowseCategory],
    ) -> HashMap<String, String> {
        self.browse_cache
            .resolve_category_covers(categories, |category| {
                let client = Arc::clone(&self.client);
                async move {
                    let genre = genre_of(&category.id, category.params.as_deref());
                    client.category_cover(&category.id, genre).await
                }
            })
            .await
    }

    async fn browse_category_items(
        &self,
        category_id: &str,
        params: Option<&str>,
    ) -> Result<BrowsePage, ProviderError> {
        let fetch = async {
            if let Some(shelf) = category_id.strip_prefix(SHELF_KEY_PREFIX) {
                return join_sections([self.client.shelf_sections(shelf, "30").await]);
            }
            let genre = genre_of(category_id, params);
            join_sections(self.client.genre_sections(genre).await)
        };
        self.browse_cache
            .category_page_or(params.unwrap_or(category_id), fetch)
            .await
    }

    async fn get_collection_tracks(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
        _params: Option<&str>,
    ) -> Result<CollectionDetail, ProviderError> {
        let (endpoint, node, entries) = match kind {
            CatalogItemKind::Album => ("getAlbum.view", "album", "song"),
            CatalogItemKind::Playlist => ("getPlaylist.view", "playlist", "entry"),
            CatalogItemKind::Artist => ("getArtist.view", "artist", ""),
            CatalogItemKind::Track => return Err(crate::shared::track_is_no_collection()),
        };
        let response = self.client.get(endpoint, &[("id", external_id)]).await?;
        let node = &response[node];
        if kind != CatalogItemKind::Artist {
            return parser::parse_collection(kind, node, &node[entries]);
        }
        // The page of an artist still opens when the server has no top songs for them.
        let top = match text(&node["name"]) {
            Some(name) => {
                let params = [("artist", name), ("count", "30")];
                let answer = self.client.get("getTopSongs.view", &params).await;
                answer.unwrap_or_default()
            }
            None => Value::Null,
        };
        parser::parse_collection(kind, node, &top["topSongs"]["song"])
    }

    async fn fetch_cover_bytes(&self, cover_id: &str) -> Result<(Vec<u8>, String), ProviderError> {
        self.client.cover(cover_id).await
    }

    async fn get_user_library(&self) -> Result<BrowsePage, ProviderError> {
        if !self.config().is_configured() {
            return Ok(BrowsePage::complete(Vec::new()));
        }
        let fetch = async {
            let (playlists, starred) = tokio::join!(
                self.client.playlists_named(""),
                self.client
                    .starred_sections("Favorite Songs", "Favorite Albums"),
            );
            let playlists = playlists.map(|mut items| {
                items.truncate(30);
                vec![BrowseSection::new(
                    "navidrome-user-playlists",
                    "Your Playlists",
                    items,
                )]
            });
            join_sections([playlists, starred])
        };
        self.browse_cache.user_library_or(fetch).await
    }

    async fn clear_stream_cache(&self) -> Result<u64, ProviderError> {
        self.browse_cache.clear();
        Ok(0)
    }
}
