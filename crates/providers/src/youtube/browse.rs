//! Categories, collections and the user's library.

use super::*;

const CATEGORY_COVER_CONCURRENCY: usize = 6;

impl YouTubeMusicProvider {
    /// The first page of an album, playlist or artist, with covers still pointing at YouTube, and
    /// the token for the rest of a long playlist.
    pub(super) async fn first_collection_page(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
        params: Option<&str>,
    ) -> Result<(CollectionDetail, Option<String>), ProviderError> {
        let browse_id = match kind {
            CatalogItemKind::Playlist if !external_id.starts_with("VL") => {
                format!("VL{external_id}")
            }
            CatalogItemKind::Track => {
                return Err(ProviderError::Validation(
                    "A track cannot be opened as a collection.".to_string(),
                ));
            }
            _ => external_id.to_string(),
        };
        let mut payload = json!({ "browseId": browse_id });
        if let Some(p) = params.filter(|s| !s.is_empty()) {
            payload["params"] = serde_json::Value::String(p.to_string());
        }
        let body = self
            .innertube
            .post_ytm("browse", payload, self.cookie_opt())
            .await?;
        Ok((
            parser::parse_collection_detail(&body, kind, external_id),
            parser::parse_playlist_continuation_token(&body),
        ))
    }
}

impl YouTubeMusicProvider {
    pub(super) async fn load_categories(&self) -> Result<Vec<BrowseCategory>, ProviderError> {
        if let Some(mut cached) = self.browse_cache.load_fresh_categories() {
            self.browse_cache.fill_category_covers(&mut cached);
            return Ok(cached);
        }
        let body = self
            .innertube
            .post_ytm(
                "browse",
                json!({ "browseId": "FEmusic_moods_and_genres" }),
                self.cookie_opt(),
            )
            .await?;
        let mut categories = parser::parse_moods_and_genres(&body);
        for cat in &mut categories {
            cat.cover_url = proxy_cover_url_if_remote("youtube", cat.cover_url.take());
        }
        self.browse_cache.fill_category_covers(&mut categories);
        self.browse_cache.save_categories(&mut categories);
        Ok(categories)
    }

    pub(super) async fn load_category_covers(
        &self,
        categories: &[BrowseCategory],
    ) -> HashMap<String, String> {
        let innertube = Arc::clone(&self.innertube);
        let cookie = self.cookie_opt().map(str::to_string);
        self.browse_cache
            .resolve_category_covers(categories, CATEGORY_COVER_CONCURRENCY, move |cat| {
                let innertube = Arc::clone(&innertube);
                let cookie = cookie.clone();
                async move {
                    let category_params = cat.params.as_deref().unwrap_or(&cat.id);
                    let res = innertube
                        .post_ytm(
                            "browse",
                            json!({
                                "browseId": "FEmusic_moods_and_genres_category",
                                "params": category_params,
                            }),
                            cookie.as_deref(),
                        )
                        .await;
                    let raw = res
                        .ok()
                        .and_then(|body| parser::parse_first_playlist_cover(&body));
                    proxy_cover_url_if_remote("youtube", raw)
                }
            })
            .await
    }

    pub(super) async fn load_category_items(
        &self,
        category_id: &str,
        params: Option<&str>,
    ) -> Result<BrowsePage, ProviderError> {
        let cache_key = params.unwrap_or(category_id);
        if let Some(cached) = self.browse_cache.load_fresh_category_sections(cache_key) {
            return Ok(BrowsePage::complete(cached));
        }
        let body = self
            .innertube
            .post_ytm(
                "browse",
                json!({
                    "browseId": "FEmusic_moods_and_genres_category",
                    "params": cache_key,
                }),
                self.cookie_opt(),
            )
            .await?;
        let mut sections = parser::parse_category_sections(&body);
        for sec in &mut sections {
            self.record_items_covers(&sec.items);
        }
        proxy_browse_section_covers("youtube", &mut sections);
        self.browse_cache
            .save_category_sections(cache_key, &sections);
        Ok(BrowsePage::complete(sections))
    }

    pub(super) async fn load_collection_tracks(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
        params: Option<&str>,
    ) -> Result<CollectionDetail, ProviderError> {
        let (mut detail, next_token) = self
            .first_collection_page(kind, external_id, params)
            .await?;
        paging::append_remaining_pages(&mut detail, next_token, |token| {
            self.innertube.post_ytm(
                "browse",
                json!({ "continuation": token }),
                self.cookie_opt(),
            )
        })
        .await;
        self.record_items_covers(&detail.tracks);
        detail.cover_url = proxy_cover_url_if_remote("youtube", detail.cover_url.take());
        proxy_catalog_item_covers("youtube", &mut detail.tracks);
        Ok(detail)
    }

    pub(super) async fn load_user_library(&self) -> Result<BrowsePage, ProviderError> {
        let Some(cookie) = self.cookie_opt() else {
            return Ok(BrowsePage::complete(Vec::new()));
        };
        if let Some(cached) = self.browse_cache.load_fresh_user_library() {
            return Ok(BrowsePage::complete(cached));
        }
        let landing = self
            .innertube
            .post_ytm(
                "browse",
                json!({ "browseId": "FEmusic_library_landing" }),
                Some(cookie),
            )
            .await;
        let mut sections = match &landing {
            Ok(body) => parser::parse_category_sections(body),
            Err(err @ ProviderError::Auth(_)) => return Err(ProviderError::Auth(err.to_string())),
            Err(_) => Vec::new(),
        };
        if sections.is_empty() {
            let playlists_body = self
                .innertube
                .post_ytm(
                    "browse",
                    json!({ "browseId": "FEmusic_liked_playlists" }),
                    Some(cookie),
                )
                .await;
            sections = match playlists_body {
                Ok(body) => parser::parse_category_sections(&body),
                Err(err) => {
                    return match landing {
                        Err(landing_err) => Err(landing_err),
                        Ok(_) => Err(err),
                    };
                }
            };
        }
        for sec in &mut sections {
            self.record_items_covers(&sec.items);
        }
        proxy_browse_section_covers("youtube", &mut sections);
        self.browse_cache.save_user_library(&sections);
        Ok(BrowsePage::complete(sections))
    }
}
