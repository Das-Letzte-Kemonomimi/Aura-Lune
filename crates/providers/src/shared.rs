//! Shared composed building blocks reused across music providers
//! (HTTP client + retry + rate limiter, TTL stream cache, and server URL validation).

use crate::ProviderError;
use crate::model::{
    BrowsePage, BrowseSection, CatalogItem, CatalogItemKind, ProviderAuthStatus, ResolvedStream,
    build_provider_cover_url, decode_uri_segment,
};
use crate::redirects;
use metadata::http::{
    BodyError, LazyClient, RateLimiter, read_bounded_body, send_with_retry, send_with_retry_paced,
};
use std::collections::{HashMap, HashSet};
use std::sync::RwLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_CACHE_ENTRIES: usize = 512;
/// Most search suggestions one source offers.
pub const MAX_SUGGESTIONS: usize = 8;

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
    /// Send its requests through [`Self::send`] or [`Self::send_once`]: the client alone does not
    /// follow a redirect to another host.
    pub fn new_direct(timeout: Duration) -> Self {
        Self {
            client: LazyClient::with_builder(build_direct_client, timeout),
            rate_limiter: None,
        }
    }

    /// [`Self::new_direct`] for whole files. A slow link may take long over one, so only the
    /// silence between two pieces is limited.
    pub fn new_direct_download(read_timeout: Duration) -> Self {
        Self {
            client: LazyClient::with_builder(build_direct_download_client, read_timeout),
            rate_limiter: None,
        }
    }

    pub fn client(&self) -> Result<&reqwest::Client, ProviderError> {
        self.client.client().map_err(request_failed)
    }

    /// Sends with retries. Another host the server redirects to gets no credentials.
    pub async fn send(
        &self,
        request: reqwest::RequestBuilder,
    ) -> Result<reqwest::Response, ProviderError> {
        let (response, _) = self.send_and_follow(request, true).await?;
        Ok(response)
    }

    /// Sends exactly once. For requests that change something: repeating one that timed out
    /// could add a song twice or remove a second one.
    pub async fn send_once(
        &self,
        request: reqwest::RequestBuilder,
    ) -> Result<reqwest::Response, ProviderError> {
        let (response, _) = self.send_tracking_host(request).await?;
        Ok(response)
    }

    /// [`Self::send_once`] that also tells whether a redirect led away from the first host.
    pub(crate) async fn send_tracking_host(
        &self,
        request: reqwest::RequestBuilder,
    ) -> Result<(reqwest::Response, bool), ProviderError> {
        self.send_and_follow(request, false).await
    }

    async fn send_and_follow(
        &self,
        request: reqwest::RequestBuilder,
        retry: bool,
    ) -> Result<(reqwest::Response, bool), ProviderError> {
        let sent = request.try_clone().and_then(|copy| copy.build().ok());
        let mut response = self.dispatch(request, retry).await?;
        let mut hosts_left = 0;
        while let Some(target) = redirects::pending_target(&response) {
            let Some((method, headers)) = sent.as_ref().and_then(redirects::for_other_host) else {
                return Err(ProviderError::Network(format!(
                    "The server redirects to another address ({}). Enter that address in Providers.",
                    target.host_str().unwrap_or_default()
                )));
            };
            if hosts_left == redirects::MAX_REDIRECTS {
                return Err(ProviderError::Network(
                    "HTTP request failed: too many redirects".to_string(),
                ));
            }
            hosts_left += 1;
            let onward = self.client()?.request(method, target).headers(headers);
            response = self.dispatch(onward, retry).await?;
        }
        Ok((response, hosts_left > 0))
    }

    async fn dispatch(
        &self,
        request: reqwest::RequestBuilder,
        retry: bool,
    ) -> Result<reqwest::Response, ProviderError> {
        // Every attempt waits for its turn, not only the first one.
        match (&self.rate_limiter, retry) {
            (Some(limiter), true) => send_with_retry_paced(request, limiter).await,
            (None, true) => send_with_retry(request).await,
            (Some(limiter), false) => {
                limiter.wait().await;
                request.send().await
            }
            (None, false) => request.send().await,
        }
        .map_err(request_failed)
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
    direct_client_builder(timeout).timeout(timeout).build()
}

fn build_direct_download_client(read_timeout: Duration) -> Result<reqwest::Client, reqwest::Error> {
    direct_client_builder(read_timeout)
        .read_timeout(read_timeout)
        .build()
}

fn direct_client_builder(timeout: Duration) -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .no_proxy()
        .user_agent(metadata::http::USER_AGENT)
        .connect_timeout(Duration::from_secs(5).min(timeout))
        .redirect(redirects::same_host_policy())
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

/// How many leading bytes [`image_mime`] needs at most. Only an SVG with a long preamble comes
/// close.
pub const IMAGE_HEAD_BYTES: usize = 4096;

/// The MIME type of an image, told by its first bytes. `None` for anything that is no image, such
/// as an error message.
pub fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    let head = &bytes[..bytes.len().min(IMAGE_HEAD_BYTES)];
    if head.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if head.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if head.starts_with(b"GIF87a") || head.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if head.starts_with(b"RIFF") && head.get(8..12) == Some(b"WEBP") {
        return Some("image/webp");
    }
    // The four bytes after the file size are reserved.
    if head.starts_with(b"BM") && head.get(6..10) == Some(&[0; 4]) {
        return Some("image/bmp");
    }
    if is_avif(head) {
        return Some("image/avif");
    }
    is_svg(head).then_some("image/svg+xml")
}

/// Whether one of the brands in the leading `ftyp` box is AVIF.
fn is_avif(head: &[u8]) -> bool {
    let Some((size, rest)) = head.split_first_chunk::<4>() else {
        return false;
    };
    let brands_end = (u32::from_be_bytes(*size) as usize).min(head.len());
    rest.starts_with(b"ftyp")
        && head
            .get(8..brands_end)
            .is_some_and(|brands| brands.chunks(4).any(|b| b == b"avif" || b == b"avis"))
}

/// Whether the first element of a markup file is `<svg>`. Error pages are markup too.
fn is_svg(head: &[u8]) -> bool {
    let text = String::from_utf8_lossy(head);
    let text = text.trim_start_matches('\u{feff}').trim_start();
    if !text.starts_with('<') {
        return false;
    }
    text.split('<')
        .find(|tag| tag.starts_with(|c: char| c.is_ascii_alphabetic()))
        .and_then(|tag| tag.strip_prefix("svg"))
        .is_some_and(|rest| rest.starts_with(|c: char| c.is_whitespace() || c == '>'))
}

/// Reads a cover of at most `metadata::MAX_COVER_BYTES` and tells its MIME type. The bytes decide
/// what it is: servers send images as `application/octet-stream`, and errors with HTTP 200.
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
    let mime = image_mime(&bytes)
        .ok_or_else(|| ProviderError::NotFound(format!("{label} sent no image as the cover")))?;
    Ok((bytes, mime.to_string()))
}

/// Whether `url` is an address of the app's own media protocol, on any supported OS.
pub fn is_app_media_url(url: &str) -> bool {
    url.starts_with("auralune-media://") || url.starts_with("https://auralune-media.localhost/")
}

/// Converts a remote `https://` cover URL into a CSP-safe `auralune-media://` proxy URL
/// so it is cached locally in `provider-covers/` and served offline by the WebView.
pub fn proxy_cover_url_if_remote(provider_id: &str, raw_url: Option<String>) -> Option<String> {
    let trimmed = raw_url?.trim().to_string();
    if trimmed.is_empty() {
        return None;
    }
    if is_app_media_url(&trimmed) {
        return Some(trimmed);
    }
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        return Some(build_provider_cover_url(provider_id, &trimmed));
    }
    Some(trimmed)
}

/// The web address of a cover: `url` itself, or the one inside an app address made by
/// [`proxy_cover_url_if_remote`]. None for an app address with only an id, which names the app's
/// own copy: downloading a cover from there would ask the app for what it is looking for.
pub fn original_cover_url(url: &str) -> Option<String> {
    let url = url.trim();
    if url.is_empty() {
        return None;
    }
    if !is_app_media_url(url) {
        return Some(url.to_string());
    }
    let original = decode_uri_segment(url.rsplit('/').next()?)?;
    (original.starts_with("https://") && !is_app_media_url(&original)).then_some(original)
}

/// Proxies all remote `cover_url` entries inside catalog items through `auralune-media://`.
pub fn proxy_catalog_item_covers(provider_id: &str, items: &mut [CatalogItem]) {
    for item in items.iter_mut() {
        let proxied = proxy_cover_url_if_remote(provider_id, item.cover_url.take());
        item.cover_url = proxied;
    }
}

/// Search suggestions for a source without its own: the names it found, artists and albums first
/// because they lead to the most.
pub fn titles_as_suggestions(mut items: Vec<CatalogItem>) -> Vec<String> {
    items.sort_by_key(|item| match item.kind {
        CatalogItemKind::Artist => 0,
        CatalogItemKind::Album => 1,
        CatalogItemKind::Playlist => 2,
        CatalogItemKind::Track => 3,
    });
    let mut seen = HashSet::new();
    items
        .into_iter()
        .map(|item| item.title.trim().to_string())
        .filter(|title| !title.is_empty() && seen.insert(title.to_lowercase()))
        .take(MAX_SUGGESTIONS)
        .collect()
}

/// Cuts the results of a search for every kind down to `limit`: songs, albums, artists, then
/// playlists. Every kind has places of its own, so that many songs do not push out the artist.
/// Places a kind leaves empty go to the others.
pub fn share_overview(items: Vec<CatalogItem>, limit: usize) -> Vec<CatalogItem> {
    let mut groups: [Vec<CatalogItem>; 4] = Default::default();
    for item in items {
        let group = match item.kind {
            CatalogItemKind::Track => 0,
            CatalogItemKind::Album => 1,
            CatalogItemKind::Artist => 2,
            CatalogItemKind::Playlist => 3,
        };
        groups[group].push(item);
    }
    // Of 30 places, the songs get the 13 that are left.
    let [albums, artists, playlists] = [8, 5, 4].map(|places| limit * places / 30);
    let reserved = [
        limit - albums - artists - playlists,
        albums,
        artists,
        playlists,
    ];
    let mut taken: [usize; 4] = std::array::from_fn(|i| groups[i].len().min(reserved[i]));
    let mut free = limit - taken.iter().sum::<usize>();
    for (taken, group) in taken.iter_mut().zip(&groups) {
        let extra = (group.len() - *taken).min(free);
        *taken += extra;
        free -= extra;
    }
    groups
        .into_iter()
        .zip(taken)
        .flat_map(|(group, count)| group.into_iter().take(count))
        .collect()
}

/// Joins the sections of a page that takes several requests. An error when none was answered.
pub(crate) fn join_sections(
    parts: [Result<Vec<BrowseSection>, ProviderError>; 2],
) -> Result<BrowsePage, ProviderError> {
    let (mut sections, is_complete) = match parts {
        [Ok(mut first), Ok(second)] => {
            first.extend(second);
            (first, true)
        }
        [Ok(one), Err(_)] | [Err(_), Ok(one)] => (one, false),
        [Err(error), Err(_)] => return Err(error),
    };
    sections.retain(|s| !s.items.is_empty());
    Ok(BrowsePage {
        sections,
        is_complete,
    })
}

/// The furthest row a search cursor of a self-hosted server may point at.
pub(crate) const MAX_SEARCH_OFFSET: usize = 10_000;

pub(crate) fn invalid_search_cursor() -> ProviderError {
    ProviderError::Validation("Invalid search page cursor.".to_string())
}

/// The row a search for one kind starts at: the digits of [`next_offset_cursor`], or 0 without a
/// cursor. A search for every kind has no further pages, so it takes none.
pub(crate) fn parse_offset_cursor(
    kind: Option<CatalogItemKind>,
    cursor: Option<&str>,
) -> Result<usize, ProviderError> {
    let Some(cursor) = cursor else {
        return Ok(0);
    };
    cursor
        .bytes()
        .all(|byte| byte.is_ascii_digit())
        .then(|| cursor.parse::<usize>().ok())
        .flatten()
        .filter(|offset| kind.is_some() && *offset <= MAX_SEARCH_OFFSET)
        .ok_or_else(invalid_search_cursor)
}

/// The cursor after a page. `raw_count` counts the rows the server sent, also those that could not
/// be read: a full page means more may follow.
pub(crate) fn next_offset_cursor(
    offset: usize,
    raw_count: usize,
    page_size: usize,
) -> Option<String> {
    let next = offset + page_size;
    (raw_count >= page_size && next <= MAX_SEARCH_OFFSET).then(|| next.to_string())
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

/// [`crate::MusicProvider::origin_scope`] of a self-hosted server: a hash of the provider and the
/// server's address in one spelling. It is stored with downloads, so it must not change.
pub(crate) fn server_origin_scope(provider_id: &str, server_url: &str) -> String {
    let address = validate_self_hosted_url(server_url)
        .unwrap_or_else(|_| server_url.trim().trim_end_matches('/').to_string());
    crate::browse_cache::compute_scope_hash(&[provider_id, &address])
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
