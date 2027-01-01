//! Lightweight Jellyfin HTTP client with self-hosted LAN support.

use super::parser::parse_items;
use crate::ProviderError;
use crate::json::owned;
use crate::model::{BrowseSection, encode_uri_segment};
use crate::shared::{
    ProviderHttp, read_bounded_image_response, read_json, validate_self_hosted_url,
};
use reqwest::header::AUTHORIZATION;
use reqwest::{Method, RequestBuilder, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::Duration;

const JELLYFIN_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct JellyfinConfig {
    pub server_url: String,
    pub username: String,
    pub user_id: String,
    pub access_token: String,
    /// The id this installation signed in with. Empty for a sign-in from before each one had its own.
    #[serde(default)]
    pub device_id: String,
}

impl JellyfinConfig {
    pub fn is_configured(&self) -> bool {
        !self.server_url.trim().is_empty()
            && !self.user_id.trim().is_empty()
            && !self.access_token.trim().is_empty()
    }
}

/// Every installation used this id once; a token from then goes on with it.
const SHARED_DEVICE_ID: &str = "auralune-desktop";

/// A sign-in ends the user's earlier session with the same `device_id` on the server.
pub fn build_media_browser_header(device_id: &str, token: Option<&str>) -> String {
    const VERSION: &str = env!("CARGO_PKG_VERSION");
    let device_id = match device_id.trim() {
        "" => SHARED_DEVICE_ID,
        id => id,
    };
    let base = format!(
        r#"MediaBrowser Client="Auralune", Device="Desktop", DeviceId="{device_id}", Version="{VERSION}""#
    );
    match token.map(str::trim).filter(|t| !t.is_empty()) {
        Some(t) => format!(r#"{base}, Token="{t}""#),
        None => base,
    }
}

/// Signs in via `/Users/AuthenticateByName`, returning `(user_id, access_token)`.
pub async fn authenticate(
    server_url: &str,
    username: &str,
    password: &str,
    device_id: &str,
) -> Result<(String, String), ProviderError> {
    let base = validate_self_hosted_url(server_url)?;
    let user = username.trim();
    if user.is_empty() || password.is_empty() {
        return Err(ProviderError::Validation(
            "Username and password must not be empty.".to_string(),
        ));
    }
    let http = ProviderHttp::new_direct(JELLYFIN_TIMEOUT);
    let request = http
        .client()?
        .post(format!("{base}/Users/AuthenticateByName"))
        .header(AUTHORIZATION, build_media_browser_header(device_id, None))
        .json(&json!({ "Username": user, "Pw": password }));
    let resp = http.send(request).await?;
    if is_refusal(resp.status()) {
        return Err(ProviderError::Auth(
            "Jellyfin rejected the username or password.".to_string(),
        ));
    }
    let body = read_json(resp, "Jellyfin sign-in").await?;
    let field = |value: &Value, name: &str| {
        owned(value).ok_or_else(|| {
            ProviderError::Auth(format!("Jellyfin response did not contain {name}."))
        })
    };
    let access_token = field(&body["AccessToken"], "an access token")?;
    Ok((field(&body["User"]["Id"], "a user ID")?, access_token))
}

pub(super) const LATEST_ALBUMS: [(&str, &str); 3] = [
    ("IncludeItemTypes", "MusicAlbum"),
    ("SortBy", "DateCreated"),
    ("SortOrder", "Descending"),
];

/// Talks to one server with one account.
pub struct JellyfinClient {
    pub(super) config: JellyfinConfig,
    http: ProviderHttp,
}

impl JellyfinClient {
    pub fn new(config: JellyfinConfig) -> Self {
        Self {
            config,
            http: ProviderHttp::new_direct(JELLYFIN_TIMEOUT),
        }
    }

    /// The server address to send the token to. The stored value is checked on every use,
    /// because it can be changed after sign-in.
    pub fn require_configured(&self) -> Result<String, ProviderError> {
        if !self.config.is_configured() {
            return Err(ProviderError::Auth(
                "Jellyfin is not configured. Add your server URL and credentials in Providers."
                    .to_string(),
            ));
        }
        validate_self_hosted_url(&self.config.server_url)
    }

    pub(super) fn user_id(&self) -> &str {
        self.config.user_id.trim()
    }

    /// The token as the header a stream is asked for with.
    pub(super) fn token_header(&self) -> (String, String) {
        let token = self.config.access_token.trim();
        ("X-Emby-Token".to_string(), token.to_string())
    }

    pub fn build_url(&self, path: &str, params: &[(&str, &str)]) -> Result<String, ProviderError> {
        let base = self.require_configured()?;
        let mut url = reqwest::Url::parse(&format!("{base}/{path}"))
            .map_err(|e| ProviderError::Validation(format!("Invalid Jellyfin URL: {e}")))?;
        if !params.is_empty() {
            url.query_pairs_mut().extend_pairs(params);
        }
        Ok(url.to_string())
    }

    fn request(
        &self,
        method: Method,
        path: &str,
        params: &[(&str, &str)],
    ) -> Result<RequestBuilder, ProviderError> {
        let url = self.build_url(path, params)?;
        let config = &self.config;
        let account = build_media_browser_header(&config.device_id, Some(&config.access_token));
        Ok(self
            .http
            .client()?
            .request(method, url)
            .header(AUTHORIZATION, account)
            .header("X-Emby-Token", config.access_token.trim()))
    }

    pub async fn get_json(
        &self,
        path: &str,
        params: &[(&str, &str)],
    ) -> Result<Value, ProviderError> {
        let request = self.request(Method::GET, path, params)?;
        let resp = self.http.send(request).await?;
        check_status(resp.status())?;
        read_json(resp, "Jellyfin").await
    }

    /// The items below the user's library that match `filter`.
    pub(super) async fn find_items(&self, filter: &[(&str, &str)]) -> Result<Value, ProviderError> {
        let path = format!("Users/{}/Items", encode_uri_segment(self.user_id()));
        let params = [&[("Recursive", "true")], filter].concat();
        self.get_json(&path, &params).await
    }

    pub(super) async fn item(&self, item_id: &str) -> Result<Value, ProviderError> {
        let user = encode_uri_segment(self.user_id());
        let id = encode_uri_segment(item_id);
        self.get_json(&format!("Users/{user}/Items/{id}"), &[])
            .await
    }

    pub(super) async fn playlist_entries(&self, playlist_id: &str) -> Result<Value, ProviderError> {
        let path = format!("Playlists/{}/Items", encode_uri_segment(playlist_id));
        self.get_json(&path, &[("userId", self.user_id())]).await
    }

    /// Sends a request that changes something on the server, exactly once. The response body
    /// is not needed (most of these answer `204 No Content`).
    pub async fn send_write(
        &self,
        method: Method,
        path: &str,
        params: &[(&str, &str)],
        body: Option<&Value>,
    ) -> Result<(), ProviderError> {
        let mut request = self.request(method, path, params)?;
        if let Some(body) = body {
            request = request.json(body);
        }
        check_status(self.http.send_once(request).await?.status())
    }

    pub async fn get_bytes(
        &self,
        path: &str,
        params: &[(&str, &str)],
    ) -> Result<(Vec<u8>, String), ProviderError> {
        let request = self.request(Method::GET, path, params)?;
        let resp = self.http.send(request).await?;
        read_bounded_image_response(resp, "Jellyfin").await
    }

    /// The items that match `filter` as one section of a page.
    pub(super) async fn section(
        &self,
        id: &str,
        title: &str,
        filter: &[(&str, &str)],
    ) -> Result<Vec<BrowseSection>, ProviderError> {
        let found = self
            .find_items(&[filter, &[("Limit", "30")]].concat())
            .await?;
        Ok(vec![BrowseSection::new(id, title, parse_items(&found))])
    }

    /// A cover that stands for the category: that of its first item which has one.
    pub(super) async fn category_cover(&self, category_id: &str, genre: &str) -> Option<String> {
        let filter: &[(&str, &str)] = match category_id {
            "__shelf:latest" => &LATEST_ALBUMS,
            "__shelf:favorites" => &[
                ("IsFavorite", "true"),
                ("IncludeItemTypes", "MusicAlbum,Audio"),
            ],
            "__shelf:random" => &[
                ("IncludeItemTypes", "Audio,MusicAlbum"),
                ("SortBy", "Random"),
            ],
            _ => &[("Genres", genre), ("IncludeItemTypes", "MusicAlbum,Audio")],
        };
        let found = self
            .find_items(&[filter, &[("Limit", "1")]].concat())
            .await
            .ok()?;
        parse_items(&found)
            .into_iter()
            .find_map(|item| item.cover_url)
    }
}

fn is_refusal(status: StatusCode) -> bool {
    matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
}

fn check_status(status: StatusCode) -> Result<(), ProviderError> {
    if is_refusal(status) {
        return Err(ProviderError::Auth(
            "Jellyfin session expired or was rejected (401/403). Sign in again.".to_string(),
        ));
    }
    if status == StatusCode::NOT_FOUND {
        return Err(ProviderError::NotFound(
            "Jellyfin item not found.".to_string(),
        ));
    }
    if !status.is_success() {
        return Err(ProviderError::Network(format!(
            "Jellyfin API returned HTTP {status}"
        )));
    }
    Ok(())
}
