//! Categories, collections and the user's library.

use super::*;

const MOODS_PAGE: &str = "FEmusic_moods_and_genres";

fn category_request(category_id: &str, params: Option<&str>) -> Value {
    json!({
        "browseId": "FEmusic_moods_and_genres_category",
        "params": params.unwrap_or(category_id),
    })
}

impl YouTubeMusicProvider {
    async fn browse(&self, browse_id: &str) -> Result<Value, ProviderError> {
        self.post("browse", json!({ "browseId": browse_id })).await
    }

    /// The first page of an album, playlist or artist, with covers still pointing at YouTube, and
    /// the token for the rest of a long playlist.
    pub(super) async fn first_collection_page(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
        params: Option<&str>,
    ) -> Result<(CollectionDetail, Option<String>), ProviderError> {
        let browse_id = match kind {
            CatalogItemKind::Track => return Err(track_is_no_collection()),
            CatalogItemKind::Playlist if !external_id.starts_with("VL") => {
                format!("VL{external_id}")
            }
            _ => external_id.to_string(),
        };
        let mut payload = json!({ "browseId": browse_id });
        if let Some(params) = params.filter(|s| !s.is_empty()) {
            payload["params"] = params.into();
        }
        let body = self.post("browse", payload).await?;
        Ok((
            parser::parse_collection_detail(&body, kind, external_id),
            parser::parse_playlist_continuation_token(&body),
        ))
    }

    pub(super) async fn load_categories(&self) -> Result<Vec<BrowseCategory>, ProviderError> {
        let fetch = async {
            let mut categories = parser::parse_moods_and_genres(&self.browse(MOODS_PAGE).await?);
            for category in &mut categories {
                category.cover_url =
                    proxy_cover_url_if_remote(PROVIDER_ID, category.cover_url.take());
            }
            Ok(categories)
        };
        self.browse_cache.categories_or(fetch).await
    }

    pub(super) async fn load_category_covers(
        &self,
        categories: &[BrowseCategory],
    ) -> HashMap<String, String> {
        self.browse_cache
            .resolve_category_covers(categories, |category| {
                let innertube = Arc::clone(&self.innertube);
                let cookie = self.cookie_opt().map(str::to_string);
                async move {
                    let payload = category_request(&category.id, category.params.as_deref());
                    let page = innertube.post_ytm("browse", payload, cookie.as_deref());
                    let cover = parser::parse_first_playlist_cover(&page.await.ok()?);
                    proxy_cover_url_if_remote(PROVIDER_ID, cover)
                }
            })
            .await
    }

    /// The sections of an answer, with their covers led through the app.
    fn prepare_page(&self, body: &Value) -> BrowsePage {
        let mut sections = parser::parse_category_sections(body);
        for section in &mut sections {
            self.record_items_covers(&section.items);
            proxy_catalog_item_covers(PROVIDER_ID, &mut section.items);
        }
        BrowsePage::complete(sections)
    }

    pub(super) async fn load_category_items(
        &self,
        category_id: &str,
        params: Option<&str>,
    ) -> Result<BrowsePage, ProviderError> {
        let fetch = async {
            let payload = category_request(category_id, params);
            Ok(self.prepare_page(&self.post("browse", payload).await?))
        };
        self.browse_cache
            .category_page_or(params.unwrap_or(category_id), fetch)
            .await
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
            self.post("browse", json!({ "continuation": token }))
        })
        .await;
        self.record_items_covers(&detail.tracks);
        detail.cover_url = proxy_cover_url_if_remote(PROVIDER_ID, detail.cover_url.take());
        proxy_catalog_item_covers(PROVIDER_ID, &mut detail.tracks);
        Ok(detail)
    }

    pub(super) async fn load_user_library(&self) -> Result<BrowsePage, ProviderError> {
        if self.cookie_opt().is_none() {
            return Ok(BrowsePage::complete(Vec::new()));
        }
        let fetch = async {
            let failure = match self.browse("FEmusic_library_landing").await {
                Ok(body) => {
                    let page = self.prepare_page(&body);
                    if !page.sections.is_empty() {
                        return Ok(page);
                    }
                    None
                }
                Err(err @ ProviderError::Auth(_)) => return Err(err),
                Err(err) => Some(err),
            };
            // The landing page is empty for some accounts, while this one lists their playlists.
            match self.browse("FEmusic_liked_playlists").await {
                Ok(body) => Ok(self.prepare_page(&body)),
                Err(err) => Err(failure.unwrap_or(err)),
            }
        };
        self.browse_cache.user_library_or(fetch).await
    }
}
