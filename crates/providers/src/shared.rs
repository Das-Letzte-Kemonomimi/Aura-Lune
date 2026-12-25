//! Shared composed building blocks reused across music providers
//! (HTTP client + retry + rate limiter, TTL stream cache, and server URL validation).

use crate::ProviderError;
use crate::model::{
    BrowseSection, CatalogItem, PROVIDER_COVER_URL_PREFIX, ProviderAuthStatus, ResolvedStream,
    build_provider_cover_url,
};
use metadata::http::{
    BodyError, LazyClient, RateLimiter, read_bounded_body, send_with_retry, send_with_retry_paced,
};
use std::collections::HashMap;
use std::sync::RwLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_CACHE_ENTRIES: usize = 512;

/// Shared HTTP transport with uniform User-Agent, retries, and optional rate limiting.
#[derive(Debug)]
pub struct ProviderHttp {
    client: LazyClient,
    rate_limiter: Option<RateLimiter>,
}

impl ProviderHttp {
    pub fn new(timeout: Duration, min_interval: Option<Duration>) -> Self {
        Self {
            client: LazyClient::new(timeout),
            rate_limiter: min_interval.map(RateLimiter::new),
        }
    }

    /// For URLs chosen by the UI or a server answer: names must resolve to public addresses.
    pub fn new_public(timeout: Duration) -> Self {
        Self {
            client: LazyClient::public(timeout),
            rate_limiter: None,
        }
    }

    /// Direct HTTP client bypassing system proxies (for self-hosted LAN/localhost servers).
    pub fn new_direct(timeout: Duration) -> Self {
        Self {
            client: LazyClient::with_builder(build_direct_client, timeout),
            rate_limiter: None,
        }
    }

    pub fn client(&self) -> Result<&reqwest::Client, ProviderError> {
        self.client.client().map_err(request_failed)
    }

    pub async fn send(
        &self,
        request: reqwest::RequestBuilder,
    ) -> Result<reqwest::Response, ProviderError> {
        // Every attempt waits for its turn, not only the first one.
        match &self.rate_limiter {
            Some(limiter) => send_with_retry_paced(request, limiter).await,
            None => send_with_retry(request).await,
        }
        .map_err(request_failed)
    }

    /// Sends exactly once. For requests that change something: repeating one that timed out
    /// could add a song twice or remove a second one.
    pub async fn send_once(
        &self,
        request: reqwest::RequestBuilder,
    ) -> Result<reqwest::Response, ProviderError> {
        if let Some(limiter) = &self.rate_limiter {
            limiter.wait().await;
        }
        request.send().await.map_err(request_failed)
    }
}

/// How a server account is shown in the settings: `user @ host`.
pub fn server_auth_status(
    is_configured: bool,
    server_url: &str,
    username: &str,
) -> ProviderAuthStatus {
    if !is_configured {
        return ProviderAuthStatus::SignedOut;
    }
    let host_label = reqwest::Url::parse(server_url.trim())
        .ok()
        .and_then(|url| url.host_str().map(str::to_string))
        .unwrap_or_else(|| server_url.to_string());
    ProviderAuthStatus::SignedIn {
        account_label: format!("{} @ {host_label}", username.trim()),
    }
}

fn build_direct_client(timeout: Duration) -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .no_proxy()
        .user_agent(metadata::http::USER_AGENT)
        .connect_timeout(Duration::from_secs(5).min(timeout))
        .timeout(timeout)
        .build()
}

fn request_failed(e: reqwest::Error) -> ProviderError {
    // The request URL in the error carries the signed query (Subsonic `t` / `s`).
    ProviderError::Network(domain::redact::redact_urls(&format!(
        "HTTP request failed: {e}"
    )))
}

/// Whether `path` is a file that resolves, symlinks included, to a place inside `dir`.
/// Both are canonicalized, so `..` segments and links pointing out of `dir` do not count.
pub fn is_file_inside_dir(dir: &std::path::Path, path: &std::path::Path) -> bool {
    let (Ok(dir), Ok(path)) = (dir.canonicalize(), path.canonicalize()) else {
        return false;
    };
    path.is_file() && path.starts_with(dir)
}

/// Normalizes a `Content-Type` header (`image/png; charset=utf-8` -> `image/png`) and streams
/// the image payload bounded by `metadata::MAX_COVER_BYTES`.
pub async fn read_bounded_image_response(
    resp: reqwest::Response,
    label: &str,
) -> Result<(Vec<u8>, String), ProviderError> {
    let status = resp.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        return Err(ProviderError::Auth(format!(
            "{label} cover returned HTTP {status}"
        )));
    }
    if !status.is_success() {
        return Err(ProviderError::NotFound(format!(
            "{label} cover returned HTTP {status}"
        )));
    }
    let mime = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/jpeg")
        .split(';')
        .next()
        .unwrap_or("image/jpeg")
        .trim()
        .to_ascii_lowercase();
    let bytes = read_bounded_body(resp, metadata::MAX_COVER_BYTES)
        .await
        .map_err(|e| match e {
            BodyError::TooLarge => {
                ProviderError::Validation(format!("{label} cover exceeds maximum allowed size"))
            }
            BodyError::Network(e) => ProviderError::Network(domain::redact::redact_urls(&format!(
                "Failed reading {label} cover bytes: {e}"
            ))),
        })?;
    Ok((bytes, mime))
}

/// Converts a remote `https://` cover URL into a CSP-safe `auralune-media://` proxy URL
/// so it is cached locally in `provider-covers/` and served offline by the WebView.
pub fn proxy_cover_url_if_remote(provider_id: &str, raw_url: Option<String>) -> Option<String> {
    let trimmed = raw_url?.trim().to_string();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with(PROVIDER_COVER_URL_PREFIX)
        || trimmed.starts_with("auralune-media://")
        || trimmed.starts_with("https://auralune-media.localhost/")
    {
        return Some(trimmed);
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return Some(build_provider_cover_url(provider_id, &trimmed));
    }
    Some(trimmed)
}

/// Proxies all remote `cover_url` entries inside catalog items through `auralune-media://`.
pub fn proxy_catalog_item_covers(provider_id: &str, items: &mut [CatalogItem]) {
    for item in items.iter_mut() {
        let proxied = proxy_cover_url_if_remote(provider_id, item.cover_url.take());
        item.cover_url = proxied;
    }
}

/// Proxies all remote `cover_url` entries inside browse sections through `auralune-media://`.
pub fn proxy_browse_section_covers(provider_id: &str, sections: &mut [BrowseSection]) {
    for section in sections.iter_mut() {
        proxy_catalog_item_covers(provider_id, &mut section.items);
    }
}

#[derive(Debug, Clone)]
struct CacheEntry {
    stream: ResolvedStream,
    inserted_at_ms: u64,
}

/// Bounded in-memory TTL cache for resolved stream URLs (e.g., YouTube `googlevideo.com`).
#[derive(Debug, Default)]
pub struct StreamUrlCache {
    entries: RwLock<HashMap<String, CacheEntry>>,
}

impl StreamUrlCache {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get(&self, key: &str) -> Option<ResolvedStream> {
        let now = now_epoch_ms();
        let guard = self.entries.read().ok()?;
        let entry = guard.get(key)?;
        if let Some(exp) = entry.stream.expires_at_epoch_ms {
            // Refresh 60 s before expiry so playback never starts on a dying link.
            if now.saturating_add(60_000) >= exp {
                return None;
            }
        }
        Some(entry.stream.clone())
    }

    pub fn insert(&self, key: String, stream: ResolvedStream) {
        let Ok(mut guard) = self.entries.write() else {
            return;
        };
        if guard.len() >= MAX_CACHE_ENTRIES {
            // Evict expired entries first, then the oldest inserted entry.
            let now = now_epoch_ms();
            guard.retain(|_, v| {
                v.stream
                    .expires_at_epoch_ms
                    .is_none_or(|exp| exp > now.saturating_add(60_000))
            });
            if guard.len() >= MAX_CACHE_ENTRIES
                && let Some(oldest_key) = guard
                    .iter()
                    .min_by_key(|(_, v)| v.inserted_at_ms)
                    .map(|(k, _)| k.clone())
            {
                guard.remove(&oldest_key);
            }
        }
        guard.insert(
            key,
            CacheEntry {
                stream,
                inserted_at_ms: now_epoch_ms(),
            },
        );
    }

    pub fn invalidate(&self, key: &str) {
        if let Ok(mut guard) = self.entries.write() {
            guard.remove(key);
        }
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.entries.write() {
            guard.clear();
        }
    }
}

pub fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

/// Validates a user-configured self-hosted server URL (e.g., Navidrome / Jellyfin).
///
/// Unlike `metadata::net_guard::ensure_public_https_url`, self-hosted servers routinely live on
/// `http://localhost:4533` or private LAN IPs, so HTTP and private hosts are permitted while
/// malformed schemes, missing hosts, and embedded `user:pass@` credentials are rejected.
pub fn validate_self_hosted_url(raw: &str) -> Result<String, ProviderError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ProviderError::Validation(
            "Server URL must not be empty.".to_string(),
        ));
    }
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|e| ProviderError::Validation(format!("Invalid server URL: {e}")))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(ProviderError::Validation(
            "Server URL must use http:// or https://.".to_string(),
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(ProviderError::Validation(
            "Server URL must not embed credentials.".to_string(),
        ));
    }
    if parsed.host_str().is_none_or(str::is_empty) {
        return Err(ProviderError::Validation(
            "Server URL must contain a host name or IP address.".to_string(),
        ));
    }
    Ok(parsed.to_string().trim_end_matches('/').to_string())
}

/// Parses `"MM:SS"` or `"HH:MM:SS"` into milliseconds.
pub fn parse_duration_text_ms(text: &str) -> Option<u64> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parts: Vec<u64> = trimmed
        .split(':')
        .map(|p| p.trim().parse::<u64>().ok())
        .collect::<Option<Vec<_>>>()?;
    let secs = match parts.as_slice() {
        [m, s] => m.checked_mul(60)?.checked_add(*s)?,
        [h, m, s] => h
            .checked_mul(3600)?
            .checked_add(m.checked_mul(60)?)?
            .checked_add(*s)?,
        _ => return None,
    };
    secs.checked_mul(1000)
}
