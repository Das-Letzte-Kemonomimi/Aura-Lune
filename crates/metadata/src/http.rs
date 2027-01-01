//! Shared HTTP settings for the metadata services: User-Agent, timeouts, retries
//! on transient server errors, and request rate limiting.

use crate::error::MetadataError;
use crate::net_guard::{BlockedAddress, PublicOnlyResolver};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

/// User-Agent required by MusicBrainz / AcoustID / LRCLIB (name, version, contact).
pub const USER_AGENT: &str = concat!(
    "Auralune/",
    env!("CARGO_PKG_VERSION"),
    " ( https://github.com/Das-Letzte-Kemonomimi/Aura-Lune )"
);

/// Maximum number of attempts for one request (the first one + retries).
pub const MAX_ATTEMPTS: u32 = 3;
/// Longest `Retry-After` honoured, so the UI does not wait forever.
const MAX_RETRY_AFTER: Duration = Duration::from_secs(5);

/// Maximum number of redirects for one request.
pub const MAX_REDIRECTS: usize = 5;

/// What to do with one redirect of a request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RedirectVerdict {
    Follow,
    /// The chain is longer than [`MAX_REDIRECTS`].
    TooMany,
    /// A public host sent the request to `localhost` or a non-internet address.
    LocalTarget,
}

/// Decides one redirect: `previous` are the URLs requested so far, `next` the one it points to.
pub fn redirect_verdict(previous: &[reqwest::Url], next: &reqwest::Url) -> RedirectVerdict {
    if previous.len() >= MAX_REDIRECTS {
        return RedirectVerdict::TooMany;
    }
    let from_public = previous
        .first()
        .is_some_and(|first| !is_local_target(first));
    if from_public && is_local_target(next) {
        return RedirectVerdict::LocalTarget;
    }
    RedirectVerdict::Follow
}

/// The redirect policy of every client that fetches something the UI or a server chose: public
/// hosts may not bounce the request to `localhost` or a private address (SSRF via redirect).
pub fn redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        match redirect_verdict(attempt.previous(), attempt.url()) {
            RedirectVerdict::Follow => attempt.follow(),
            RedirectVerdict::TooMany => attempt.error("too many redirects"),
            RedirectVerdict::LocalTarget => {
                attempt.error("redirect to a local address is not allowed")
            }
        }
    })
}

/// HTTP client with a uniform User-Agent and connect and total request timeouts.
///
/// Redirects from a public host to `localhost` or a non-internet IP address are
/// rejected (protection against SSRF via redirect, see [`crate::net_guard`]).
///
/// Fails when TLS cannot be set up, e.g. without any trusted root certificate. There is no
/// fallback client on purpose: it would have neither the timeouts nor the redirect guard.
///
/// Names may resolve to any address. Use [`build_public_client`] when the UI or a server answer
/// chooses the URL.
pub fn build_client(timeout: Duration) -> Result<reqwest::Client, reqwest::Error> {
    client_builder(timeout).build()
}

/// [`build_client`] that also refuses names resolving to a local address. IP addresses in a URL
/// are not resolved, so [`crate::net_guard::ensure_public_https_url`] must still check it first.
pub fn build_public_client(timeout: Duration) -> Result<reqwest::Client, reqwest::Error> {
    client_builder(timeout)
        .dns_resolver(PublicOnlyResolver::from_env())
        .build()
}

fn client_builder(timeout: Duration) -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(5).min(timeout))
        .timeout(timeout)
        .redirect(redirect_policy())
}

/// Builds a client with the given total request timeout.
pub type ClientBuilderFn = fn(Duration) -> Result<reqwest::Client, reqwest::Error>;

/// A client built on first use and shared by clones. Creating a service never fails; a client
/// that cannot be built is an error of the request that needs it, and the next one tries again.
#[derive(Debug, Clone)]
pub struct LazyClient {
    build: ClientBuilderFn,
    timeout: Duration,
    cell: Arc<OnceLock<reqwest::Client>>,
}

impl LazyClient {
    /// [`build_client`] on first use.
    pub fn new(timeout: Duration) -> Self {
        Self::with_builder(build_client, timeout)
    }

    /// [`build_public_client`] on first use.
    pub fn public(timeout: Duration) -> Self {
        Self::with_builder(build_public_client, timeout)
    }

    pub fn with_builder(build: ClientBuilderFn, timeout: Duration) -> Self {
        Self {
            build,
            timeout,
            cell: Arc::default(),
        }
    }

    pub fn client(&self) -> Result<&reqwest::Client, reqwest::Error> {
        if let Some(client) = self.cell.get() {
            return Ok(client);
        }
        let client = (self.build)(self.timeout)?;
        Ok(self.cell.get_or_init(|| client))
    }
}

/// Whether the URL points directly at `localhost` or a non-public IP address.
fn is_local_target(url: &reqwest::Url) -> bool {
    let Some(host) = url.host_str() else {
        return true;
    };
    let host = host.trim_matches(['[', ']']).trim_end_matches('.');
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        !crate::net_guard::is_public_ip(ip)
    } else {
        let lower = host.to_ascii_lowercase();
        lower == "localhost" || lower.ends_with(".localhost")
    }
}

/// Whether the response means a transient problem worth retrying.
pub fn is_retryable_status(status: reqwest::StatusCode) -> bool {
    matches!(status.as_u16(), 429 | 502 | 503 | 504)
}

/// Delay before the next attempt: `Retry-After` (seconds, capped) or 0.5 s · 3^(n-1).
pub fn retry_delay(attempt: u32, retry_after: Option<&str>) -> Duration {
    if let Some(secs) = retry_after.and_then(|v| v.trim().parse::<u64>().ok()) {
        return Duration::from_secs(secs).min(MAX_RETRY_AFTER);
    }
    Duration::from_millis(500 * 3u64.pow(attempt.saturating_sub(1)))
}

/// Whether the request never left because [`PublicOnlyResolver`] refused the address.
fn is_blocked_address(error: &reqwest::Error) -> bool {
    let mut source = std::error::Error::source(error);
    while let Some(cause) = source {
        if cause.is::<BlockedAddress>() {
            return true;
        }
        source = cause.source();
    }
    false
}

/// Sends a request, retrying on network errors and 429/502/503/504 statuses.
/// A refused local address is not retried: the answer would be the same.
/// Requests with a non-clonable body (a stream) are sent only once.
pub async fn send_with_retry(
    request: reqwest::RequestBuilder,
) -> Result<reqwest::Response, reqwest::Error> {
    send_attempts(request, None).await
}

/// [`send_with_retry`] for a service with a rate limit: every attempt waits for its turn.
pub async fn send_with_retry_paced(
    request: reqwest::RequestBuilder,
    limiter: &RateLimiter,
) -> Result<reqwest::Response, reqwest::Error> {
    send_attempts(request, Some(limiter)).await
}

async fn send_attempts(
    request: reqwest::RequestBuilder,
    limiter: Option<&RateLimiter>,
) -> Result<reqwest::Response, reqwest::Error> {
    let mut attempt = 1;
    loop {
        if let Some(limiter) = limiter {
            limiter.wait().await;
        }
        let Some(next) = request.try_clone() else {
            return request.send().await;
        };
        let result = next.send().await;
        let delay = match &result {
            _ if attempt >= MAX_ATTEMPTS => return result,
            Ok(resp) if is_retryable_status(resp.status()) => {
                let retry_after = resp.headers().get(reqwest::header::RETRY_AFTER);
                retry_delay(attempt, retry_after.and_then(|v| v.to_str().ok()))
            }
            Err(e) if (e.is_connect() || e.is_timeout()) && !is_blocked_address(e) => {
                retry_delay(attempt, None)
            }
            _ => return result,
        };
        tracing::debug!(
            "Retrying HTTP request (attempt {}) in {:?}",
            attempt + 1,
            delay
        );
        tokio::time::sleep(delay).await;
        attempt += 1;
    }
}

/// Why [`read_bounded_body`] gave up.
#[derive(Debug, thiserror::Error)]
pub enum BodyError {
    #[error("The response is larger than allowed")]
    TooLarge,
    #[error(transparent)]
    Network(#[from] reqwest::Error),
}

impl BodyError {
    /// As the error of a metadata service; `too_large` says what was larger than allowed.
    pub(crate) fn or_too_large(self, too_large: &str) -> MetadataError {
        match self {
            Self::TooLarge => MetadataError::Query(too_large.to_string()),
            Self::Network(e) => e.into(),
        }
    }
}

/// Reads a response of at most `max_bytes`. The size is checked while reading too, because a
/// server may leave out `Content-Length`.
pub async fn read_bounded_body(
    mut resp: reqwest::Response,
    max_bytes: u64,
) -> Result<Vec<u8>, BodyError> {
    let announced = resp.content_length().unwrap_or(0);
    if announced > max_bytes {
        return Err(BodyError::TooLarge);
    }
    let mut bytes = Vec::with_capacity(announced as usize);
    while let Some(chunk) = resp.chunk().await? {
        if bytes.len() as u64 + chunk.len() as u64 > max_bytes {
            return Err(BodyError::TooLarge);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

/// Minimum interval between consecutive requests to one service (e.g. MusicBrainz 1/s,
/// AcoustID 3/s). Shared by client clones.
#[derive(Debug)]
pub struct RateLimiter {
    min_interval: Duration,
    last: Mutex<Option<Instant>>,
}

impl RateLimiter {
    pub fn new(min_interval: Duration) -> Self {
        Self {
            min_interval,
            last: Mutex::new(None),
        }
    }

    /// Waits until `min_interval` has passed since the previous request and reserves the current slot.
    pub async fn wait(&self) {
        let mut last = self.last.lock().await;
        if let Some(t) = *last {
            let elapsed = t.elapsed();
            if elapsed < self.min_interval {
                tokio::time::sleep(self.min_interval - elapsed).await;
            }
        }
        *last = Some(Instant::now());
    }
}
