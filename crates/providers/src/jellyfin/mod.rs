//! Self-hosted Jellyfin media server provider implementing `MusicProvider`.

pub mod client;
pub mod parser;
mod sync;

pub use client::{JellyfinClient, JellyfinConfig};

use crate::browse_cache::{compute_scope_hash, BrowseDiskCache};
use crate::model::{
    encode_uri_segment, BrowseCategory, BrowseSection, CatalogItem, CatalogItemKind,
    CollectionDetail, LimitationSeverity, ProviderAuthKind, ProviderAuthStatus,
    ProviderCapabilities, ProviderLimitation, ResolvedStream,
};
use crate::provider::MusicProvider;
use crate::shared::{hydrate_category_covers, resolve_cached_category_covers};
use crate::ProviderError;
use async_trait::async_trait;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};

pub struct JellyfinProvider {
    config: Arc<JellyfinConfig>,
    client: Arc<JellyfinClient>,
    category_covers: RwLock<HashMap<String, String>>,
    browse_cache: BrowseDiskCache,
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
        let browse_cache = BrowseDiskCache::new(
            browse_cache_dir.as_deref(),
            "jellyfin",
            scope_hash,
            cache_enabled && config.is_configured(),
        );
        Self {
            config: Arc::new(config),
            client: Arc::new(JellyfinClient::new()),
            category_covers: RwLock::new(HashMap::new()),
            browse_cache,
        }
    }

    pub async fn authenticate(
        server_url: &str,
        username: &str,
        password: &str,
    ) -> Result<(String, String), ProviderError> {
        let client = JellyfinClient::new();
        client
            .authenticate_by_name(server_url, username, password)
            .await
    }
}

#[async_trait]
impl MusicProvider for JellyfinProvider {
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
    ) -> Result<Vec<CatalogItem>, ProviderError> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        self.client.require_configured(&self.config)?;
        let include_types = match kind {
            Some(CatalogItemKind::Track) => "Audio",
            Some(CatalogItemKind::Album) => "MusicAlbum",
            Some(CatalogItemKind::Artist) => "MusicArtist",
            Some(CatalogItemKind::Playlist) => "Playlist",
            None => "Audio,MusicAlbum,MusicArtist,Playlist",
        };
        let limit_str = limit.clamp(1, 50).to_string();
        let uid = encode_uri_segment(self.config.user_id.trim());
        let path = format!("Users/{uid}/Items");
        let body = self
            .client
            .get_json(
                &self.config,
                &path,
                &[
                    ("SearchTerm", trimmed),
                    ("Recursive", "true"),
                    ("IncludeItemTypes", include_types),
                    ("Fields", "PrimaryImageAspectRatio"),
                    ("Limit", &limit_str),
                ],
            )
            .await?;
        let mut items = parser::parse_items_array(&body);
        if let Some(target_kind) = kind {
            items.retain(|item| item.kind == target_kind);
        }
        items.truncate(limit);
        Ok(items)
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
            hydrate_category_covers(&self.category_covers, Some(&self.browse_cache), &mut cached);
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
        if !self.config.is_configured() {
            return HashMap::new();
        }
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
                    let uid = encode_uri_segment(config.user_id.trim());
                    let items_path = format!("Users/{uid}/Items");
                    let body = match cat.id.as_str() {
                        "__shelf:latest" => {
                            client
                                .get_json(
                                    &config,
                                    &items_path,
                                    &[
                                        ("Recursive", "true"),
                                        ("IncludeItemTypes", "MusicAlbum"),
                                        ("SortBy", "DateCreated"),
                                        ("SortOrder", "Descending"),
                                        ("Limit", "1"),
                                    ],
                                )
                                .await
                        }
                        "__shelf:favorites" => {
                            client
                                .get_json(
                                    &config,
                                    &items_path,
                                    &[
                                        ("Recursive", "true"),
                                        ("IsFavorite", "true"),
                                        ("IncludeItemTypes", "MusicAlbum,Audio"),
                                        ("Limit", "1"),
                                    ],
                                )
                                .await
                        }
                        "__shelf:random" => {
                            client
                                .get_json(
                                    &config,
                                    &items_path,
                                    &[
                                        ("Recursive", "true"),
                                        ("IncludeItemTypes", "Audio,MusicAlbum"),
                                        ("SortBy", "Random"),
                                        ("Limit", "1"),
                                    ],
                                )
                                .await
                        }
                        _ => {
                            let genre = cat
                                .params
                                .as_deref()
                                .or_else(|| cat.id.strip_prefix("genre:"))
                                .unwrap_or(&cat.title);
                            client
                                .get_json(
                                    &config,
                                    &items_path,
                                    &[
                                        ("Recursive", "true"),
                                        ("Genres", genre),
                                        ("IncludeItemTypes", "MusicAlbum,Audio"),
                                        ("Limit", "1"),
                                    ],
                                )
                                .await
                        }
                    };
                    body.ok().and_then(|b| {
                        parser::parse_items_array(&b)
                            .into_iter()
                            .find_map(|item| item.cover_url)
                    })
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
        self.client.require_configured(&self.config)?;
        let cache_key = params.unwrap_or(category_id);
        let is_random = category_id == "__shelf:random";
        if !is_random {
            if let Some(cached) = self.browse_cache.load_fresh_category_sections(cache_key) {
                return Ok(cached);
            }
        }
        let uid = encode_uri_segment(self.config.user_id.trim());
        let items_path = format!("Users/{uid}/Items");
        let sections = match category_id {
            "__shelf:latest" => {
                let body = self
                    .client
                    .get_json(
                        &self.config,
                        &items_path,
                        &[
                            ("Recursive", "true"),
                            ("IncludeItemTypes", "MusicAlbum"),
                            ("SortBy", "DateCreated"),
                            ("SortOrder", "Descending"),
                            ("Limit", "30"),
                        ],
                    )
                    .await?;
                vec![BrowseSection {
                    id: "latest-albums".to_string(),
                    title: "Albums".to_string(),
                    items: parser::parse_items_array(&body),
                }]
            }
            "__shelf:favorites" => {
                let (songs_res, albums_res) = tokio::join!(
                    self.client.get_json(
                        &self.config,
                        &items_path,
                        &[
                            ("Recursive", "true"),
                            ("IsFavorite", "true"),
                            ("IncludeItemTypes", "Audio"),
                            ("Limit", "30"),
                        ],
                    ),
                    self.client.get_json(
                        &self.config,
                        &items_path,
                        &[
                            ("Recursive", "true"),
                            ("IsFavorite", "true"),
                            ("IncludeItemTypes", "MusicAlbum"),
                            ("Limit", "30"),
                        ],
                    ),
                );
                let mut out = Vec::new();
                if let Ok(b) = songs_res {
                    let items = parser::parse_items_array(&b);
                    if !items.is_empty() {
                        out.push(BrowseSection {
                            id: "fav-songs".to_string(),
                            title: "Songs".to_string(),
                            items,
                        });
                    }
                }
                if let Ok(b) = albums_res {
                    let items = parser::parse_items_array(&b);
                    if !items.is_empty() {
                        out.push(BrowseSection {
                            id: "fav-albums".to_string(),
                            title: "Albums".to_string(),
                            items,
                        });
                    }
                }
                out
            }
            "__shelf:random" => {
                let body = self
                    .client
                    .get_json(
                        &self.config,
                        &items_path,
                        &[
                            ("Recursive", "true"),
                            ("IncludeItemTypes", "Audio"),
                            ("SortBy", "Random"),
                            ("Limit", "30"),
                        ],
                    )
                    .await?;
                vec![BrowseSection {
                    id: "random-songs".to_string(),
                    title: "Songs".to_string(),
                    items: parser::parse_items_array(&body),
                }]
            }
            _ => {
                let genre = params
                    .or_else(|| category_id.strip_prefix("genre:"))
                    .unwrap_or(category_id);
                let song_params = [
                    ("Recursive", "true"),
                    ("Genres", genre),
                    ("IncludeItemTypes", "Audio"),
                    ("Limit", "30"),
                ];
                let album_params = [
                    ("Recursive", "true"),
                    ("Genres", genre),
                    ("IncludeItemTypes", "MusicAlbum"),
                    ("Limit", "30"),
                ];
                let (songs_res, albums_res) = tokio::join!(
                    self.client
                        .get_json(&self.config, &items_path, &song_params),
                    self.client
                        .get_json(&self.config, &items_path, &album_params),
                );
                let mut out = Vec::new();
                if let Ok(b) = albums_res {
                    let items = parser::parse_items_array(&b);
                    if !items.is_empty() {
                        out.push(BrowseSection {
                            id: "genre-albums".to_string(),
                            title: "Albums".to_string(),
                            items,
                        });
                    }
                }
                if let Ok(b) = songs_res {
                    let items = parser::parse_items_array(&b);
                    if !items.is_empty() {
                        out.push(BrowseSection {
                            id: "genre-songs".to_string(),
                            title: "Songs".to_string(),
                            items,
                        });
                    }
                }
                out
            }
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
        self.client.require_configured(&self.config)?;
        let uid = encode_uri_segment(self.config.user_id.trim());
        let eid = encode_uri_segment(external_id);
        let meta_path = format!("Users/{uid}/Items/{eid}");
        let items_path = format!("Users/{uid}/Items");
        match kind {
            CatalogItemKind::Album | CatalogItemKind::Playlist => {
                // A playlist has its own order, which removing an entry by position relies on.
                let (tracks_path, track_params) = if kind == CatalogItemKind::Playlist {
                    (
                        format!("Playlists/{eid}/Items"),
                        vec![("userId", self.config.user_id.trim())],
                    )
                } else {
                    (
                        items_path.clone(),
                        vec![
                            ("ParentId", external_id),
                            ("Recursive", "true"),
                            ("IncludeItemTypes", "Audio"),
                            ("SortBy", "ParentIndexNumber,IndexNumber,SortName"),
                        ],
                    )
                };
                let (meta_res, tracks_body) = tokio::join!(
                    self.client.get_json(&self.config, &meta_path, &[]),
                    self.client
                        .get_json(&self.config, &tracks_path, &track_params),
                );
                Ok(parser::parse_collection_detail(
                    meta_res.ok().as_ref(),
                    &tracks_body?,
                    kind,
                    external_id,
                ))
            }
            CatalogItemKind::Artist => {
                let artist_params = [
                    ("ArtistIds", external_id),
                    ("Recursive", "true"),
                    ("IncludeItemTypes", "Audio"),
                    ("SortBy", "SortName"),
                    ("Limit", "50"),
                ];
                let (meta_res, tracks_body) = tokio::join!(
                    self.client.get_json(&self.config, &meta_path, &[]),
                    self.client
                        .get_json(&self.config, &items_path, &artist_params),
                );
                Ok(parser::parse_collection_detail(
                    meta_res.ok().as_ref(),
                    &tracks_body?,
                    kind,
                    external_id,
                ))
            }
            CatalogItemKind::Track => Err(ProviderError::Validation(
                "A track cannot be opened as a collection.".to_string(),
            )),
        }
    }

    async fn get_user_library(&self) -> Result<Vec<BrowseSection>, ProviderError> {
        if !self.config.is_configured() {
            return Ok(Vec::new());
        }
        if let Some(cached) = self.browse_cache.load_fresh_user_library() {
            return Ok(cached);
        }
        let uid = encode_uri_segment(self.config.user_id.trim());
        let items_path = format!("Users/{uid}/Items");
        let (pl_res, fav_res) = tokio::join!(
            self.client.get_json(
                &self.config,
                &items_path,
                &[
                    ("Recursive", "true"),
                    ("IncludeItemTypes", "Playlist"),
                    ("Limit", "30"),
                ],
            ),
            self.client.get_json(
                &self.config,
                &items_path,
                &[
                    ("Recursive", "true"),
                    ("IsFavorite", "true"),
                    ("IncludeItemTypes", "Audio,MusicAlbum"),
                    ("Limit", "30"),
                ],
            ),
        );
        let mut sections = Vec::new();
        match (pl_res, fav_res) {
            (Err(err), Err(_)) => return Err(err),
            (pl, fav) => {
                if let Ok(b) = pl {
                    let items = parser::parse_items_array(&b);
                    if !items.is_empty() {
                        sections.push(BrowseSection {
                            id: "jellyfin-user-playlists".to_string(),
                            title: "Your Playlists".to_string(),
                            items,
                        });
                    }
                }
                if let Ok(b) = fav {
                    let items = parser::parse_items_array(&b);
                    if !items.is_empty() {
                        sections.push(BrowseSection {
                            id: "jellyfin-user-favorites".to_string(),
                            title: "Favorites".to_string(),
                            items,
                        });
                    }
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
