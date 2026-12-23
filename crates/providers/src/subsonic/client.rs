//! Subsonic / OpenSubsonic HTTP client with `md5(password + salt)` auth signing.

use crate::ProviderError;
use crate::shared::{
    ProviderHttp, now_epoch_ms, read_bounded_image_response, validate_self_hosted_url,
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

/// Computes `(salt, md5_hex(password + salt))` for Subsonic token authentication.
pub fn compute_auth_token(password: &str, salt: &str) -> String {
    let mut hasher = Md5::new();
    hasher.update(password.as_bytes());
    hasher.update(salt.as_bytes());
    hex::encode(hasher.finalize())
}

fn generate_salt() -> String {
    let ts = now_epoch_ms();
    let seq = SALT_COUNTER.fetch_add(1, Ordering::Relaxed);
    let mut hasher = Md5::new();
    hasher.update(format!("{ts}:{seq}").as_bytes());
    let digest = hex::encode(hasher.finalize());
    digest[..12].to_string()
}

pub struct SubsonicClient {
    http: ProviderHttp,
}

impl SubsonicClient {
    pub fn new() -> Self {
        Self {
            http: ProviderHttp::new_direct(HTTP_TIMEOUT),
        }
    }

    pub fn signed_url(
        &self,
        cfg: &NavidromeConfig,
        endpoint: &str,
        extra_params: &[(&str, &str)],
    ) -> Result<String, ProviderError> {
        if !cfg.is_configured() {
            return Err(ProviderError::Auth(
                "Navidrome is not configured. Add your server URL, username, and password."
                    .to_string(),
            ));
        }
        let base = validate_self_hosted_url(&cfg.server_url)?;
        let salt = generate_salt();
        let token = compute_auth_token(&cfg.password, &salt);
        let mut parsed = reqwest::Url::parse(&format!("{base}/rest/{endpoint}"))
            .map_err(|e| ProviderError::Validation(format!("Invalid endpoint URL: {e}")))?;
        {
            let mut qp = parsed.query_pairs_mut();
            qp.append_pair("u", cfg.username.trim());
            qp.append_pair("t", &token);
            qp.append_pair("s", &salt);
            qp.append_pair("v", SUBSONIC_API_VERSION);
            qp.append_pair("c", SUBSONIC_CLIENT_NAME);
            qp.append_pair("f", "json");
            for (k, v) in extra_params {
                qp.append_pair(k, v);
            }
        }
        Ok(parsed.to_string())
    }

    pub async fn get_json(
        &self,
        cfg: &NavidromeConfig,
        endpoint: &str,
        extra_params: &[(&str, &str)],
    ) -> Result<Value, ProviderError> {
        let url = self.signed_url(cfg, endpoint, extra_params)?;
        let resp = self.http.send(self.http.client()?.get(url)).await?;
        Self::read_json(resp).await
    }

    /// Like [`Self::get_json`] without retries, for endpoints that change something.
    pub async fn get_json_once(
        &self,
        cfg: &NavidromeConfig,
        endpoint: &str,
        extra_params: &[(&str, &str)],
    ) -> Result<Value, ProviderError> {
        let url = self.signed_url(cfg, endpoint, extra_params)?;
        let resp = self.http.send_once(self.http.client()?.get(url)).await?;
        Self::read_json(resp).await
    }

    async fn read_json(resp: reqwest::Response) -> Result<Value, ProviderError> {
        let status = resp.status();
        if !status.is_success() {
            return Err(ProviderError::Network(format!(
                "Navidrome returned HTTP {status}"
            )));
        }
        resp.json::<Value>().await.map_err(|e| {
            ProviderError::Network(domain::redact::redact_urls(&format!(
                "Invalid Navidrome JSON: {e}"
            )))
        })
    }

    pub async fn get_bytes(
        &self,
        cfg: &NavidromeConfig,
        endpoint: &str,
        extra_params: &[(&str, &str)],
    ) -> Result<(Vec<u8>, String), ProviderError> {
        let url = self.signed_url(cfg, endpoint, extra_params)?;
        let resp = self.http.send(self.http.client()?.get(url)).await?;
        read_bounded_image_response(resp, "Navidrome").await
    }
}

impl Default for SubsonicClient {
    fn default() -> Self {
        Self::new()
    }
}
