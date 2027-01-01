//! Subsonic / OpenSubsonic HTTP client with `md5(password + salt)` auth signing.

use super::parser::{parse_items, subsonic_response};
use crate::ProviderError;
use crate::model::{BrowseSection, CatalogItem, CatalogItemKind};
use crate::shared::{
    ProviderHttp, now_epoch_ms, read_bounded_image_response, read_json, validate_self_hosted_url,
};
use md5::{Digest, Md5};
use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

const SUBSONIC_API_VERSION: &str = "1.16.1";
const SUBSONIC_CLIENT_NAME: &str = "Auralune";
const HTTP_TIMEOUT: Duration = Duration::from_secs(12);

static SALT_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Default)]
pub struct NavidromeConfig {
    pub server_url: String,
    pub username: String,
    pub password: String,
}

impl NavidromeConfig {
    pub fn is_configured(&self) -> bool {
        !self.server_url.trim().is_empty()
            && !self.username.trim().is_empty()
            && !self.password.is_empty()
    }
}

/// `md5(password + salt)` in hex, the token of Subsonic's authentication.
pub fn compute_auth_token(password: &str, salt: &str) -> String {
    hex::encode(Md5::digest(format!("{password}{salt}")))
}

fn generate_salt() -> String {
    let seq = SALT_COUNTER.fetch_add(1, Ordering::Relaxed);
    let digest = Md5::digest(format!("{}:{seq}", now_epoch_ms()));
    hex::encode(&digest[..6])
}

/// Talks to one server with one account.
pub struct SubsonicClient {
    pub(super) config: NavidromeConfig,
    http: ProviderHttp,
}

impl SubsonicClient {
    pub fn new(config: NavidromeConfig) -> Self {
        Self {
            config,
            http: ProviderHttp::new_direct(HTTP_TIMEOUT),
        }
    }

    pub fn signed_url(
        &self,
        endpoint: &str,
        params: &[(&str, &str)],
    ) -> Result<String, ProviderError> {
        if !self.config.is_configured() {
            return Err(ProviderError::Auth(
                "Navidrome is not configured. Add your server URL, username, and password."
                    .to_string(),
            ));
        }
        let base = validate_self_hosted_url(&self.config.server_url)?;
        let salt = generate_salt();
        let token = compute_auth_token(&self.config.password, &salt);
        let mut url = reqwest::Url::parse(&format!("{base}/rest/{endpoint}"))
            .map_err(|e| ProviderError::Validation(format!("Invalid endpoint URL: {e}")))?;
        url.query_pairs_mut()
            .append_pair("u", self.config.username.trim())
            .append_pair("t", &token)
            .append_pair("s", &salt)
            .append_pair("v", SUBSONIC_API_VERSION)
            .append_pair("c", SUBSONIC_CLIENT_NAME)
            .append_pair("f", "json")
            .extend_pairs(params);
        Ok(url.to_string())
    }

    /// Asks an endpoint and returns its `subsonic-response`.
    pub async fn get(
        &self,
        endpoint: &str,
        params: &[(&str, &str)],
    ) -> Result<Value, ProviderError> {
        let url = self.signed_url(endpoint, params)?;
        let resp = self.http.send(self.http.client()?.get(url)).await?;
        subsonic_response(read_json(resp, "Navidrome").await?)
    }

    /// Calls an endpoint that changes something, exactly once.
    pub async fn change(
        &self,
        endpoint: &str,
        params: &[(&str, &str)],
    ) -> Result<(), ProviderError> {
        let url = self.signed_url(endpoint, params)?;
        let resp = self.http.send_once(self.http.client()?.get(url)).await?;
        subsonic_response(read_json(resp, "Navidrome").await?)?;
        Ok(())
    }

    pub async fn cover(&self, cover_id: &str) -> Result<(Vec<u8>, String), ProviderError> {
        let url = self.signed_url("getCoverArt.view", &[("id", cover_id), ("size", "512")])?;
        let resp = self.http.send(self.http.client()?.get(url)).await?;
        read_bounded_image_response(resp, "Navidrome").await
    }

    /// The albums of a list: `newest`, `frequent`, `byGenre`…
    async fn albums(&self, params: &[(&str, &str)]) -> Result<Vec<CatalogItem>, ProviderError> {
        let response = self.get("getAlbumList2.view", params).await?;
        Ok(parse_items(
            CatalogItemKind::Album,
            &response["albumList2"]["album"],
        ))
    }

    async fn genre_songs(
        &self,
        genre: &str,
        count: &str,
    ) -> Result<Vec<CatalogItem>, ProviderError> {
        let params = [("genre", genre), ("count", count)];
        let response = self.get("getSongsByGenre.view", &params).await?;
        Ok(parse_items(
            CatalogItemKind::Track,
            &response["songsByGenre"]["song"],
        ))
    }

    /// The songs and albums of a genre.
    pub(super) async fn genre_sections(
        &self,
        genre: &str,
    ) -> [Result<Vec<BrowseSection>, ProviderError>; 2] {
        let params = [("type", "byGenre"), ("genre", genre), ("size", "25")];
        let (songs, albums) = tokio::join!(self.genre_songs(genre, "30"), self.albums(&params));
        [
            songs.map(|items| vec![BrowseSection::new("genre-songs", "Songs", items)]),
            albums.map(|items| vec![BrowseSection::new("genre-albums", "Albums", items)]),
        ]
    }

    /// The sections of one of the app's shelves, with at most `size` items where the server
    /// takes a limit.
    pub(super) async fn shelf_sections(
        &self,
        shelf: &str,
        size: &str,
    ) -> Result<Vec<BrowseSection>, ProviderError> {
        match shelf {
            "starred" => self.starred_sections("Songs", "Albums").await,
            "random" => {
                let response = self.get("getRandomSongs.view", &[("size", size)]).await?;
                let songs = parse_items(CatalogItemKind::Track, &response["randomSongs"]["song"]);
                Ok(vec![BrowseSection::new("random-songs", "Songs", songs)])
            }
            list => {
                let albums = self.albums(&[("type", list), ("size", size)]).await?;
                Ok(vec![BrowseSection::new(list, "Albums", albums)])
            }
        }
    }

    pub(super) async fn starred_sections(
        &self,
        songs_title: &str,
        albums_title: &str,
    ) -> Result<Vec<BrowseSection>, ProviderError> {
        let response = self.get("getStarred2.view", &[]).await?;
        let starred = &response["starred2"];
        let songs = parse_items(CatalogItemKind::Track, &starred["song"]);
        let albums = parse_items(CatalogItemKind::Album, &starred["album"]);
        Ok(vec![
            BrowseSection::new("starred-songs", songs_title, songs),
            BrowseSection::new("starred-albums", albums_title, albums),
        ])
    }

    /// A cover that stands for the category: that of its first item which has one.
    pub(super) async fn category_cover(&self, category_id: &str, genre: &str) -> Option<String> {
        let items = match category_id.strip_prefix("__shelf:") {
            Some(shelf) => {
                let sections = self.shelf_sections(shelf, "1").await.ok()?;
                sections.into_iter().flat_map(|s| s.items).collect()
            }
            None => self.genre_songs(genre, "1").await.ok()?,
        };
        items.into_iter().find_map(|item| item.cover_url)
    }

    /// Every playlist whose name contains `query`, in any case.
    pub(super) async fn playlists_named(
        &self,
        query: &str,
    ) -> Result<Vec<CatalogItem>, ProviderError> {
        let response = self.get("getPlaylists.view", &[]).await?;
        let mut playlists = parse_items(
            CatalogItemKind::Playlist,
            &response["playlists"]["playlist"],
        );
        let query = query.to_lowercase();
        playlists.retain(|playlist| playlist.title.to_lowercase().contains(&query));
        Ok(playlists)
    }
}
