//! Self-hosted Jellyfin media server provider implementing `MusicProvider`.

pub mod client;
pub mod parser;
mod sync;

use crate::ProviderError;
use crate::browse_cache::{ProviderBrowseCache, compute_scope_hash};
use crate::json::rows;
use crate::model::{
    BrowseCategory, BrowsePage, CatalogItem, CatalogItemKind, CollectionDetail, ProviderAuthStatus,
    ProviderCapabilities, ProviderLimitation, ResolvedStream, SearchPage, encode_uri_segment,
    genre_of,
};
use crate::provider::MusicProvider;
use crate::shared::{
    join_sections, next_offset_cursor, parse_offset_cursor, playable_song_id, require_track,
    share_overview, titles_as_suggestions,
};
use async_trait::async_trait;
use client::LATEST_ALBUMS;
pub use client::{JellyfinClient, JellyfinConfig, authenticate};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

pub struct JellyfinProvider {
    client: Arc<JellyfinClient>,
    browse_cache: ProviderBrowseCache,
}

impl JellyfinProvider {
    pub fn new(config: JellyfinConfig) -> Self {
        Self::with_browse_cache(config, None, false)
    }

    pub fn with_browse_cache(
        config: JellyfinConfig,
        browse_cache_dir: Option<&Path>,
        cache_enabled: bool,
    ) -> Self {
        let browse_cache = ProviderBrowseCache::new(
            browse_cache_dir,
            "jellyfin",
            compute_scope_hash(&["jellyfin", &config.server_url, &config.user_id]),
            cache_enabled && config.is_configured(),
        );
        Self {
            client: Arc::new(JellyfinClient::new(config)),
            browse_cache,
        }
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
        // Jellyfin 12 only looks at `Limit * 3` matches before it applies `StartIndex`, so the limit
        // grows with the offset, and the caller cuts the answer to the page.
        let limit = (offset + page_size).to_string();
        let filter = [
            ("SearchTerm", query),
            ("IncludeItemTypes", include_types),
            ("Fields", "PrimaryImageAspectRatio"),
            ("StartIndex", &offset.to_string()),
            ("Limit", &limit),
        ];
        self.client.find_items(&filter).await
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
        let (read, failed): (Vec<_>, Vec<_>) = [songs, albums, artists, playlists]
            .into_iter()
            .partition(Result::is_ok);
        // The other kinds are still worth showing when one cannot be read.
        if read.is_empty()
            && let Some(Err(error)) = failed.into_iter().next()
        {
            return Err(error);
        }
        let items = read.into_iter().flatten().flat_map(|page| page.items);
        Ok(SearchPage {
            items: share_overview(items.collect(), limit),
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
        let rows = rows(&body["Items"]);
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

    async fn genre_page(&self, genre: &str) -> Result<BrowsePage, ProviderError> {
        let albums = [("Genres", genre), ("IncludeItemTypes", "MusicAlbum")];
        let songs = [("Genres", genre), ("IncludeItemTypes", "Audio")];
        let (albums, songs) = tokio::join!(
            self.client.section("genre-albums", "Albums", &albums),
            self.client.section("genre-songs", "Songs", &songs),
        );
        join_sections([albums, songs])
    }

    async fn favorites_page(&self) -> Result<BrowsePage, ProviderError> {
        let songs = [("IsFavorite", "true"), ("IncludeItemTypes", "Audio")];
        let albums = [("IsFavorite", "true"), ("IncludeItemTypes", "MusicAlbum")];
        let (songs, albums) = tokio::join!(
            self.client.section("fav-songs", "Songs", &songs),
            self.client.section("fav-albums", "Albums", &albums),
        );
        join_sections([songs, albums])
    }
}

#[async_trait]
impl MusicProvider for JellyfinProvider {
    fn origin_scope(&self) -> String {
        crate::shared::server_origin_scope(self.id(), &self.client.config.server_url)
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
        ProviderCapabilities::self_hosted()
    }

    fn auth_status(&self) -> ProviderAuthStatus {
        let config = &self.client.config;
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
            self.client.config.is_configured(),
            "Connect your own Jellyfin server URL and account credentials.",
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
        match kind {
            None => self.search_every_kind(query, page_size).await,
            Some(kind) => self.search_page(query, kind, offset, page_size).await,
        }
    }

    /// The names of the first matches: the item search is the request known to work on every
    /// supported server.
    async fn suggest(&self, query: &str) -> Result<Vec<String>, ProviderError> {
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let body = self
            .search_items(query, "Audio,MusicAlbum,MusicArtist,Playlist", 0, 10)
            .await?;
        let mut items = parser::parse_items(&body);
        items.truncate(10);
        Ok(titles_as_suggestions(items))
    }

    async fn resolve_stream(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<ResolvedStream, ProviderError> {
        let song_id = encode_uri_segment(&playable_song_id(self, kind, external_id).await?);
        let path = format!("Audio/{song_id}/stream");
        Ok(ResolvedStream {
            url: self.client.build_url(&path, &[("static", "true")])?,
            headers: vec![self.client.token_header()],
            ..Default::default()
        })
    }

    async fn get_track_info(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<CatalogItem, ProviderError> {
        require_track(kind)?;
        parser::parse_item(&self.client.item(external_id).await?)
            .ok_or_else(|| ProviderError::NotFound("Track not found in Jellyfin".to_string()))
    }

    async fn browse_categories(&self) -> Result<Vec<BrowseCategory>, ProviderError> {
        let fetch = async {
            let user = [("UserId", self.client.user_id())];
            let body = self.client.get_json("MusicGenres", &user).await?;
            Ok(parser::parse_genres_to_categories(&body))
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
            let client = &self.client;
            match category_id {
                "__shelf:latest" => {
                    let albums = client.section("latest-albums", "Albums", &LATEST_ALBUMS);
                    join_sections([albums.await])
                }
                "__shelf:random" => {
                    let filter = [("IncludeItemTypes", "Audio"), ("SortBy", "Random")];
                    join_sections([client.section("random-songs", "Songs", &filter).await])
                }
                "__shelf:favorites" => self.favorites_page().await,
                _ => self.genre_page(genre_of(category_id, params)).await,
            }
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
        let filter: &[(&str, &str)] = match kind {
            CatalogItemKind::Track => return Err(crate::shared::track_is_no_collection()),
            CatalogItemKind::Playlist => &[],
            CatalogItemKind::Album => &[
                ("ParentId", external_id),
                ("IncludeItemTypes", "Audio"),
                ("SortBy", "ParentIndexNumber,IndexNumber,SortName"),
            ],
            CatalogItemKind::Artist => &[
                ("ArtistIds", external_id),
                ("IncludeItemTypes", "Audio"),
                ("SortBy", "SortName"),
                ("Limit", "50"),
            ],
        };
        let client = &self.client;
        let tracks = async {
            // A playlist has its own order, which removing an entry by position relies on.
            if kind == CatalogItemKind::Playlist {
                client.playlist_entries(external_id).await
            } else {
                client.find_items(filter).await
            }
        };
        let (meta, tracks) = tokio::join!(client.item(external_id), tracks);
        Ok(parser::parse_collection_detail(
            meta.ok().as_ref(),
            &tracks?,
            kind,
            external_id,
        ))
    }

    async fn get_user_library(&self) -> Result<BrowsePage, ProviderError> {
        if !self.client.config.is_configured() {
            return Ok(BrowsePage::complete(Vec::new()));
        }
        let fetch = async {
            let playlists = [("IncludeItemTypes", "Playlist")];
            let favorites = [
                ("IsFavorite", "true"),
                ("IncludeItemTypes", "Audio,MusicAlbum"),
            ];
            let (playlists, favorites) = tokio::join!(
                self.client
                    .section("jellyfin-user-playlists", "Your Playlists", &playlists),
                self.client
                    .section("jellyfin-user-favorites", "Favorites", &favorites),
            );
            join_sections([playlists, favorites])
        };
        self.browse_cache.user_library_or(fetch).await
    }

    async fn clear_stream_cache(&self) -> Result<u64, ProviderError> {
        self.browse_cache.clear();
        Ok(0)
    }

    async fn fetch_cover_bytes(&self, cover_id: &str) -> Result<(Vec<u8>, String), ProviderError> {
        let path = format!("Items/{}/Images/Primary", encode_uri_segment(cover_id));
        self.client
            .get_bytes(&path, &[("maxWidth", "512"), ("quality", "90")])
            .await
    }
}
