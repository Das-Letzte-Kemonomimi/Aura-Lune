//! Shared composed building blocks reused across music providers
//! (HTTP client + retry + rate limiter, TTL stream cache, and server URL validation).

use crate::browse_cache::BrowseDiskCache;
use crate::model::{
    build_provider_cover_url, BrowseCategory, BrowseSection, CatalogItem, ResolvedStream,
    PROVIDER_COVER_URL_PREFIX,
};
use crate::ProviderError;
use metadata::http::{build_client, send_with_retry, RateLimiter};
use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

const MAX_CACHE_ENTRIES: usize = 512;

/// Shared HTTP transport with uniform User-Agent, retries, and optional rate limiting.
#[derive(Debug)]
pub struct ProviderHttp {
    client: reqwest::Client,
    rate_limiter: Option<RateLimiter>,
}

impl ProviderHttp {
    pub fn new(timeout: Duration, min_interval: Option<Duration>) -> Self {
        Self {
            client: build_client(timeout),
            rate_limiter: min_interval.map(RateLimiter::new),
        }
    }

    /// Direct HTTP client bypassing system proxies (for self-hosted LAN/localhost servers).
    pub fn new_direct(timeout: Duration) -> Self {
        let client = reqwest::Client::builder()
            .no_proxy()
            .user_agent(metadata::http::USER_AGENT)
            .connect_timeout(Duration::from_secs(5).min(timeout))
            .timeout(timeout)
            .build()
            .unwrap_or_else(|_| build_client(timeout));
        Self {
            client,
            rate_limiter: None,
        }
    }

    pub fn client(&self) -> &reqwest::Client {
        &self.client
    }

    pub async fn send(
        &self,
        request: reqwest::RequestBuilder,
    ) -> Result<reqwest::Response, ProviderError> {
        if let Some(limiter) = &self.rate_limiter {
            limiter.wait().await;
        }
        send_with_retry(request).await.map_err(request_failed)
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
    mut resp: reqwest::Response,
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
    if resp
        .content_length()
        .is_some_and(|len| len > metadata::MAX_COVER_BYTES)
    {
        return Err(ProviderError::Validation(format!(
            "{label} cover exceeds maximum allowed size"
        )));
    }
    let mut bytes = Vec::with_capacity(
        resp.content_length()
            .unwrap_or(0)
            .min(metadata::MAX_COVER_BYTES) as usize,
    );
    while let Some(chunk) = resp.chunk().await.map_err(|e| {
        ProviderError::Network(domain::redact::redact_urls(&format!(
            "Failed reading {label} cover bytes: {e}"
        )))
    })? {
        if (bytes.len() as u64).saturating_add(chunk.len() as u64) > metadata::MAX_COVER_BYTES {
            return Err(ProviderError::Validation(format!(
                "{label} cover exceeds maximum allowed size"
            )));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok((bytes, mime))
}

/// Hydrates missing category cover URLs from an in-memory map and an optional on-disk browse cache.
pub fn hydrate_category_covers(
    mem_cache: &RwLock<HashMap<String, String>>,
    disk_cache: Option<&BrowseDiskCache>,
    categories: &mut [BrowseCategory],
) {
    let disk_map = disk_cache
        .map(BrowseDiskCache::get_fresh_cover_map)
        .unwrap_or_default();
    let mem_guard = mem_cache.read().ok();
    for cat in categories.iter_mut() {
        if cat.cover_url.as_ref().is_none_or(String::is_empty) {
            if let Some(url) = mem_guard.as_ref().and_then(|c| c.get(&cat.id)) {
                cat.cover_url = Some(url.clone());
            } else if let Some(url) = disk_map.get(&cat.id) {
                cat.cover_url = Some(url.clone());
            }
        }
    }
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

/// Shared concurrent resolver for category thumbnail covers across providers.
/// Uses the in-memory `cache`, optional `disk_cache`, and limits concurrent network fetches.
pub async fn resolve_cached_category_covers<F, Fut>(
    cache: &RwLock<HashMap<String, String>>,
    disk_cache: Option<&BrowseDiskCache>,
    categories: &[BrowseCategory],
    concurrency: usize,
    fetch_one: F,
) -> HashMap<String, String>
where
    F: Fn(BrowseCategory) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Option<String>> + Send + 'static,
{
    let mut out = HashMap::new();
    let mut pending = Vec::new();
    let disk_map = disk_cache
        .map(BrowseDiskCache::get_fresh_cover_map)
        .unwrap_or_default();
    {
        let guard = cache.read().ok();
        for cat in categories {
            if let Some(existing) = cat.cover_url.as_ref().filter(|s| !s.is_empty()) {
                out.insert(cat.id.clone(), existing.clone());
            } else if let Some(cached) = guard.as_ref().and_then(|c| c.get(&cat.id)) {
                out.insert(cat.id.clone(), cached.clone());
            } else if let Some(disk_url) = disk_map.get(&cat.id) {
                out.insert(cat.id.clone(), disk_url.clone());
            } else {
                pending.push(cat.clone());
            }
        }
    }

    if !out.is_empty() {
        if let Ok(mut guard) = cache.write() {
            for (k, v) in &out {
                guard.entry(k.clone()).or_insert_with(|| v.clone());
            }
        }
    }

    if pending.is_empty() {
        return out;
    }

    let sem = Arc::new(Semaphore::new(concurrency.max(1)));
    let fetch_fn = Arc::new(fetch_one);
    let mut join_set = JoinSet::new();

    for cat in pending {
        let sem_clone = Arc::clone(&sem);
        let f = Arc::clone(&fetch_fn);
        join_set.spawn(async move {
            let Ok(_permit) = sem_clone.acquire_owned().await else {
                return (cat.id, None);
            };
            let id = cat.id.clone();
            let cover = f(cat).await;
            (id, cover)
        });
    }

    let mut fetched = Vec::new();
    while let Some(joined) = join_set.join_next().await {
        if let Ok((cat_id, Some(cover))) = joined {
            fetched.push((cat_id, cover));
        }
    }
    if let Ok(mut guard) = cache.write() {
        for (cat_id, cover) in fetched {
            guard.insert(cat_id.clone(), cover.clone());
            out.insert(cat_id, cover);
        }
    }
    if let Some(dc) = disk_cache {
        dc.save_category_covers(&out);
    }
    out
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
            if guard.len() >= MAX_CACHE_ENTRIES {
                if let Some(oldest_key) = guard
                    .iter()
                    .min_by_key(|(_, v)| v.inserted_at_ms)
                    .map(|(k, _)| k.clone())
                {
                    guard.remove(&oldest_key);
                }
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
