//! Navidrome / OpenSubsonic provider implementing `MusicProvider`.

pub mod client;
pub mod parser;
mod sync;

pub use client::{compute_auth_token, NavidromeConfig, SubsonicClient};

use crate::browse_cache::{compute_scope_hash, BrowseDiskCache};
use crate::model::{
    BrowseCategory, BrowseSection, CatalogItem, CatalogItemKind, CollectionDetail,
    LimitationSeverity, ProviderAuthKind, ProviderAuthStatus, ProviderCapabilities,
    ProviderLimitation, ResolvedStream,
};
use crate::provider::MusicProvider;
use crate::shared::{
    hydrate_category_covers, resolve_cached_category_covers, validate_self_hosted_url,
};
use crate::ProviderError;
use async_trait::async_trait;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};

pub struct NavidromeProvider {
    config: Arc<NavidromeConfig>,
    client: Arc<SubsonicClient>,
    category_covers: RwLock<HashMap<String, String>>,
    browse_cache: BrowseDiskCache,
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
        let browse_cache = BrowseDiskCache::new(
            browse_cache_dir.as_deref(),
            "navidrome",
            scope_hash,
            cache_enabled && config.is_configured(),
        );
        Self {
            config: Arc::new(config),
            client: Arc::new(SubsonicClient::new()),
            category_covers: RwLock::new(HashMap::new()),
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
        if kind.is_none() || kind == Some(CatalogItemKind::Playlist) {
            if let Ok(pl_body) = self
                .client
                .get_json(&self.config, "getPlaylists.view", &[])
                .await
            {
                let q_lower = trimmed.to_ascii_lowercase();
                if let Ok(playlists) = parser::parse_playlists_filtered(&pl_body, &q_lower, limit) {
                    results.extend(playlists);
                }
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
            hydrate_category_covers(&self.category_covers, Some(&self.browse_cache), &mut cached);
            return Ok(cached);
        }
        let body = self
            .client
            .get_json(&self.config, "getGenres.view", &[])
            .await?;
        let mut categories = parser::parse_genres_to_categories(&body)?;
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
        let client = Arc::clone(&self.client);
        let config = Arc::clone(&self.config);
        resolve_cached_category_covers(
            &self.category_covers,
            Some(&self.browse_cache),
            categories,
            6,
            move |cat| {
                let client = Arc::clone(&client);
                let config = Arc::clone(&config);
                async move {
                    if let Some(shelf) = cat.id.strip_prefix("__shelf:") {
                        match shelf {
                            "starred" => client
                                .get_json(&config, "getStarred2.view", &[])
                                .await
                                .ok()
                                .and_then(|b| parser::parse_starred2_sections(&b).ok())
                                .and_then(|secs| {
                                    secs.into_iter()
                                        .flat_map(|s| s.items)
                                        .find_map(|i| i.cover_url)
                                }),
                            "random" => client
                                .get_json(&config, "getRandomSongs.view", &[("size", "1")])
                                .await
                                .ok()
                                .and_then(|b| parser::parse_random_songs_section(&b).ok())
                                .and_then(|s| s.items.into_iter().find_map(|i| i.cover_url)),
                            list_type => client
                                .get_json(
                                    &config,
                                    "getAlbumList2.view",
                                    &[("type", list_type), ("size", "1")],
                                )
                                .await
                                .ok()
                                .and_then(|b| {
                                    parser::parse_album_list2_section(&b, shelf, "Albums").ok()
                                })
                                .and_then(|s| s.items.into_iter().find_map(|i| i.cover_url)),
                        }
                    } else {
                        let genre = cat
                            .params
                            .as_deref()
                            .or_else(|| cat.id.strip_prefix("genre:"))
                            .unwrap_or(&cat.id);
                        client
                            .get_json(
                                &config,
                                "getSongsByGenre.view",
                                &[("genre", genre), ("count", "1")],
                            )
                            .await
                            .ok()
                            .and_then(|b| {
                                parser::parse_songs_by_genre_section(&b, "genre-songs", "Songs")
                                    .ok()
                            })
                            .and_then(|s| s.items.into_iter().find_map(|i| i.cover_url))
                    }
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
        let is_random = category_id == "__shelf:random";
        if !is_random {
            if let Some(cached) = self.browse_cache.load_fresh_category_sections(cache_key) {
                return Ok(cached);
            }
        }
        let sections = if let Some(shelf) = category_id.strip_prefix("__shelf:") {
            match shelf {
                "starred" => {
                    let body = self
                        .client
                        .get_json(&self.config, "getStarred2.view", &[])
                        .await?;
                    parser::parse_starred2_sections(&body)?
                }
                "random" => {
                    let body = self
                        .client
                        .get_json(&self.config, "getRandomSongs.view", &[("size", "30")])
                        .await?;
                    vec![parser::parse_random_songs_section(&body)?]
                }
                list_type => {
                    let body = self
                        .client
                        .get_json(
                            &self.config,
                            "getAlbumList2.view",
                            &[("type", list_type), ("size", "30")],
                        )
                        .await?;
                    vec![parser::parse_album_list2_section(&body, shelf, "Albums")?]
                }
            }
        } else {
            let genre = params
                .or_else(|| category_id.strip_prefix("genre:"))
                .unwrap_or(category_id);
            let songs_params = [("genre", genre), ("count", "30")];
            let albums_params = [("type", "byGenre"), ("genre", genre), ("size", "25")];
            let (songs_res, albums_res) = tokio::join!(
                self.client
                    .get_json(&self.config, "getSongsByGenre.view", &songs_params),
                self.client
                    .get_json(&self.config, "getAlbumList2.view", &albums_params)
            );
            let mut out = Vec::new();
            if let Ok(songs_body) = songs_res {
                if let Ok(sec) =
                    parser::parse_songs_by_genre_section(&songs_body, "genre-songs", "Songs")
                {
                    if !sec.items.is_empty() {
                        out.push(sec);
                    }
                }
            }
            if let Ok(albums_body) = albums_res {
                if let Ok(sec) =
                    parser::parse_album_list2_section(&albums_body, "genre-albums", "Albums")
                {
                    if !sec.items.is_empty() {
                        out.push(sec);
                    }
                }
            }
            out
        };
        if !is_random {
            self.browse_cache
                .save_category_sections(cache_key, &sections);
        }
        Ok(sections)
    }

    async fn get_collection_tracks(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
        _params: Option<&str>,
    ) -> Result<CollectionDetail, ProviderError> {
        match kind {
            CatalogItemKind::Album => {
                let body = self
                    .client
                    .get_json(&self.config, "getAlbum.view", &[("id", external_id)])
                    .await?;
                parser::parse_album_detail(&body)
            }
            CatalogItemKind::Playlist => {
                let body = self
                    .client
                    .get_json(&self.config, "getPlaylist.view", &[("id", external_id)])
                    .await?;
                parser::parse_playlist_detail(&body)
            }
            CatalogItemKind::Artist => {
                let artist_body = self
                    .client
                    .get_json(&self.config, "getArtist.view", &[("id", external_id)])
                    .await?;
                let artist_name = artist_body
                    .get("subsonic-response")
                    .and_then(|r| r.get("artist"))
                    .and_then(|a| a.get("name"))
                    .and_then(serde_json::Value::as_str)
                    .map(str::to_string);
                let top_body = if let Some(name) = artist_name {
                    self.client
                        .get_json(
                            &self.config,
                            "getTopSongs.view",
                            &[("artist", &name), ("count", "30")],
                        )
                        .await
                        .ok()
                } else {
                    None
                };
                parser::parse_artist_detail(&artist_body, top_body.as_ref())
            }
            CatalogItemKind::Track => Err(ProviderError::Validation(
                "A track cannot be opened as a collection.".to_string(),
            )),
        }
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
        if !self.config.is_configured() {
            return Ok(Vec::new());
        }
        if let Some(cached) = self.browse_cache.load_fresh_user_library() {
            return Ok(cached);
        }
        let (pl_res, starred_res) = tokio::join!(
            self.client.get_json(&self.config, "getPlaylists.view", &[]),
            self.client.get_json(&self.config, "getStarred2.view", &[]),
        );
        let mut sections = Vec::new();
        let (pl, starred) = match (pl_res, starred_res) {
            (Err(err), Err(_)) => return Err(err),
            (pl, starred) => (pl, starred),
        };
        if let Ok(pl_body) = pl {
            if let Ok(playlists) = parser::parse_playlists_filtered(&pl_body, "", 30) {
                if !playlists.is_empty() {
                    sections.push(BrowseSection {
                        id: "navidrome-user-playlists".to_string(),
                        title: "Your Playlists".to_string(),
                        items: playlists,
                    });
                }
            }
        }
        if let Ok(starred_body) = starred {
            if let Ok(starred_sections) = parser::parse_starred2_sections(&starred_body) {
                for mut sec in starred_sections {
                    sec.title = match sec.id.as_str() {
                        "starred-songs" => "Favorite Songs".to_string(),
                        "starred-albums" => "Favorite Albums".to_string(),
                        _ => sec.title,
                    };
                    sections.push(sec);
                }
            }
        }
        self.browse_cache.save_user_library(&sections);
        Ok(sections)
    }

    async fn clear_stream_cache(&self) -> Result<u64, ProviderError> {
        self.browse_cache.clear();
        if let Ok(mut guard) = self.category_covers.write() {
            guard.clear();
        }
        Ok(0)
    }
}
