//! Categories, collections and the user's library.

use super::*;

impl NavidromeProvider {
    pub(super) async fn load_category_covers(
        &self,
        categories: &[BrowseCategory],
    ) -> HashMap<String, String> {
        let client = Arc::clone(&self.client);
        let config = Arc::clone(&self.config);
        self.browse_cache
            .resolve_category_covers(categories, 6, move |cat| {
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
            })
            .await
    }

    pub(super) async fn load_category_items(
        &self,
        category_id: &str,
        params: Option<&str>,
    ) -> Result<Vec<BrowseSection>, ProviderError> {
        let cache_key = params.unwrap_or(category_id);
        let is_random = category_id == "__shelf:random";
        if !is_random
            && let Some(cached) = self.browse_cache.load_fresh_category_sections(cache_key)
        {
            return Ok(cached);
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
            if let Ok(songs_body) = songs_res
                && let Ok(sec) =
                    parser::parse_songs_by_genre_section(&songs_body, "genre-songs", "Songs")
                && !sec.items.is_empty()
            {
                out.push(sec);
            }
            if let Ok(albums_body) = albums_res
                && let Ok(sec) =
                    parser::parse_album_list2_section(&albums_body, "genre-albums", "Albums")
                && !sec.items.is_empty()
            {
                out.push(sec);
            }
            out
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

    pub(super) async fn load_user_library(&self) -> Result<Vec<BrowseSection>, ProviderError> {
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
        if let Ok(pl_body) = pl
            && let Ok(playlists) = parser::parse_playlists_filtered(&pl_body, "", 30)
            && !playlists.is_empty()
        {
            sections.push(BrowseSection {
                id: "navidrome-user-playlists".to_string(),
                title: "Your Playlists".to_string(),
                items: playlists,
            });
        }
        if let Ok(starred_body) = starred
            && let Ok(starred_sections) = parser::parse_starred2_sections(&starred_body)
        {
            for mut sec in starred_sections {
                sec.title = match sec.id.as_str() {
                    "starred-songs" => "Favorite Songs".to_string(),
                    "starred-albums" => "Favorite Albums".to_string(),
                    _ => sec.title,
                };
                sections.push(sec);
            }
        }
        self.browse_cache.save_user_library(&sections);
        Ok(sections)
    }
}
