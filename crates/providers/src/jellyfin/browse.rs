//! Categories, collections and the user's library.

use super::*;

impl JellyfinProvider {
    pub(super) async fn load_category_covers(
        &self,
        categories: &[BrowseCategory],
    ) -> HashMap<String, String> {
        if !self.config.is_configured() {
            return HashMap::new();
        }
        let client = Arc::clone(&self.client);
        let config = Arc::clone(&self.config);
        self.browse_cache
            .resolve_category_covers(categories, 6, move |cat| {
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
            })
            .await
    }

    pub(super) async fn load_category_items(
        &self,
        category_id: &str,
        params: Option<&str>,
    ) -> Result<Vec<BrowseSection>, ProviderError> {
        self.client.require_configured(&self.config)?;
        let cache_key = params.unwrap_or(category_id);
        let is_random = category_id == "__shelf:random";
        if !is_random
            && let Some(cached) = self.browse_cache.load_fresh_category_sections(cache_key)
        {
            return Ok(cached);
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

    pub(super) async fn load_collection_tracks(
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

    pub(super) async fn load_user_library(&self) -> Result<Vec<BrowseSection>, ProviderError> {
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
}
