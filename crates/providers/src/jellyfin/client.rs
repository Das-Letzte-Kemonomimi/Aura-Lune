//! Lightweight Jellyfin HTTP client with self-hosted LAN support.

use crate::shared::{read_bounded_image_response, validate_self_hosted_url, ProviderHttp};
use crate::ProviderError;
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

const JELLYFIN_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct JellyfinConfig {
    pub server_url: String,
    pub username: String,
    pub user_id: String,
    pub access_token: String,
}

impl JellyfinConfig {
    pub fn is_configured(&self) -> bool {
        !self.server_url.trim().is_empty()
            && !self.user_id.trim().is_empty()
            && !self.access_token.trim().is_empty()
    }
}

pub fn build_media_browser_header(token: Option<&str>) -> String {
    const BASE: &str = concat!(
        r#"MediaBrowser Client="Auralune", Device="Desktop", DeviceId="auralune-desktop", Version=""#,
        env!("CARGO_PKG_VERSION"),
        r#"""#
    );
    match token.map(str::trim).filter(|t| !t.is_empty()) {
        Some(t) => format!(r#"{BASE}, Token="{t}""#),
        None => BASE.to_string(),
    }
}

pub struct JellyfinClient {
    http: ProviderHttp,
}

impl Default for JellyfinClient {
    fn default() -> Self {
        Self::new()
    }
}

impl JellyfinClient {
    pub fn new() -> Self {
        Self {
            http: ProviderHttp::new_direct(JELLYFIN_TIMEOUT),
        }
    }

    pub fn require_configured<'a>(
        &self,
        config: &'a JellyfinConfig,
    ) -> Result<&'a str, ProviderError> {
        let base = config.server_url.trim().trim_end_matches('/');
        if base.is_empty()
            || config.user_id.trim().is_empty()
            || config.access_token.trim().is_empty()
        {
            return Err(ProviderError::Auth(
                "Jellyfin is not configured. Add your server URL and credentials in Providers."
                    .to_string(),
            ));
        }
        Ok(base)
    }

    pub fn build_url(
        &self,
        config: &JellyfinConfig,
        path: &str,
        params: &[(&str, &str)],
    ) -> Result<String, ProviderError> {
        let base = self.require_configured(config)?;
        let clean_path = path.trim_start_matches('/');
        let mut url = reqwest::Url::parse(&format!("{base}/{clean_path}"))
            .map_err(|e| ProviderError::Validation(format!("Invalid Jellyfin URL: {e}")))?;
        {
            let mut pairs = url.query_pairs_mut();
            for (k, v) in params {
                pairs.append_pair(k, v);
            }
        }
        Ok(url.to_string())
    }

    /// Authenticates via `/Users/AuthenticateByName`, returning `(user_id, access_token)`.
    pub async fn authenticate_by_name(
        &self,
        server_url: &str,
        username: &str,
        password: &str,
    ) -> Result<(String, String), ProviderError> {
        let base = validate_self_hosted_url(server_url)?;
        let user = username.trim();
        if user.is_empty() || password.is_empty() {
            return Err(ProviderError::Validation(
                "Username and password must not be empty.".to_string(),
            ));
        }
        let url = format!("{base}/Users/AuthenticateByName");
        let req = self
            .http
            .client()
            .post(url)
            .header(AUTHORIZATION, build_media_browser_header(None))
            .header(CONTENT_TYPE, "application/json")
            .json(&json!({ "Username": user, "Pw": password }));
        let resp = self.http.send(req).await?;
        let status = resp.status();
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return Err(ProviderError::Auth(
                "Jellyfin rejected the username or password.".to_string(),
            ));
        }
        if !status.is_success() {
            return Err(ProviderError::Network(format!(
                "Jellyfin sign-in returned HTTP {status}"
            )));
        }
        let body: Value = resp.json().await.map_err(|e| {
            ProviderError::Network(domain::redact::redact_urls(&format!(
                "Invalid Jellyfin auth response: {e}"
            )))
        })?;
        let access_token = body
            .get("AccessToken")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                ProviderError::Auth(
                    "Jellyfin response did not contain an access token.".to_string(),
                )
            })?
            .to_string();
        let user_id = body
            .get("User")
            .and_then(|u| u.get("Id"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                ProviderError::Auth("Jellyfin response did not contain a user ID.".to_string())
            })?
            .to_string();
        Ok((user_id, access_token))
    }

    pub async fn get_json(
        &self,
        config: &JellyfinConfig,
        path: &str,
        params: &[(&str, &str)],
    ) -> Result<Value, ProviderError> {
        let url = self.build_url(config, path, params)?;
        let req = self
            .http
            .client()
            .get(url)
            .header(
                AUTHORIZATION,
                build_media_browser_header(Some(&config.access_token)),
            )
            .header("X-Emby-Token", config.access_token.trim());
        let resp = self.http.send(req).await?;
        let status = resp.status();
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return Err(ProviderError::Auth(
                "Jellyfin session expired or was rejected (401/403). Sign in again.".to_string(),
            ));
        }
        if status == reqwest::StatusCode::NOT_FOUND {
            return Err(ProviderError::NotFound(
                "Jellyfin item not found.".to_string(),
            ));
        }
        if !status.is_success() {
            return Err(ProviderError::Network(format!(
                "Jellyfin API returned HTTP {status}"
            )));
        }
        resp.json::<Value>().await.map_err(|e| {
            ProviderError::Network(domain::redact::redact_urls(&format!(
                "Invalid Jellyfin JSON response: {e}"
            )))
        })
    }

    pub async fn get_bytes(
        &self,
        config: &JellyfinConfig,
        path: &str,
        params: &[(&str, &str)],
    ) -> Result<(Vec<u8>, String), ProviderError> {
        let url = self.build_url(config, path, params)?;
        let req = self
            .http
            .client()
            .get(url)
            .header(
                AUTHORIZATION,
                build_media_browser_header(Some(&config.access_token)),
            )
            .header("X-Emby-Token", config.access_token.trim());
        let resp = self.http.send(req).await?;
        read_bounded_image_response(resp, "Jellyfin").await
    }
}
