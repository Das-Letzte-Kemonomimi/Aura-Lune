//! YouTube Music InnerTube HTTP client (`VisitorData` guest bootstrap + `SAPISIDHASH` auth).

use crate::ProviderError;
use crate::shared::{ProviderHttp, now_epoch_ms, read_json};
use reqwest::StatusCode;
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use std::sync::RwLock;
use std::time::Duration;

const YTM_ORIGIN: &str = "https://music.youtube.com";
const YT_ORIGIN: &str = "https://www.youtube.com";
const DEFAULT_CLIENT_VERSION: &str = "1.20260601.01.00";
const DEFAULT_WEB_CLIENT_VERSION: &str = "2.20260601.01.00";
const BOOTSTRAP_TTL_MS: u64 = 12 * 60 * 60 * 1000;
const BOOTSTRAP_FAILURE_TTL_MS: u64 = 60 * 1000;
const HTTP_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone)]
struct BootstrapState {
    visitor_data: Option<String>,
    api_key: Option<String>,
    client_version: String,
    fetched_at_ms: u64,
    is_fallback: bool,
}

pub struct InnerTubeClient {
    http: ProviderHttp,
    /// Where requests are sent. The headers and the signature always name the real origins.
    music_url: String,
    web_url: String,
    bootstrap: RwLock<Option<BootstrapState>>,
    /// Held while the start page is fetched, so requests made at the same time share one fetch.
    bootstrapping: tokio::sync::Mutex<()>,
}

impl InnerTubeClient {
    pub fn new() -> Self {
        Self::build(
            ProviderHttp::new(HTTP_TIMEOUT, Some(Duration::from_millis(150))),
            YTM_ORIGIN.to_string(),
            YT_ORIGIN.to_string(),
        )
    }

    /// A client for other addresses, for tests. It ignores the system proxy and is not paced.
    pub fn with_base_urls(music: impl Into<String>, web: impl Into<String>) -> Self {
        let trimmed = |url: String| url.trim_end_matches('/').to_string();
        Self::build(
            ProviderHttp::new_direct(HTTP_TIMEOUT),
            trimmed(music.into()),
            trimmed(web.into()),
        )
    }

    fn build(http: ProviderHttp, music_url: String, web_url: String) -> Self {
        Self {
            http,
            music_url,
            web_url,
            bootstrap: RwLock::new(None),
            bootstrapping: tokio::sync::Mutex::new(()),
        }
    }

    fn fresh_bootstrap(&self) -> Option<BootstrapState> {
        let guard = self.bootstrap.read().ok()?;
        let state = guard.as_ref()?;
        let ttl = if state.is_fallback {
            BOOTSTRAP_FAILURE_TTL_MS
        } else {
            BOOTSTRAP_TTL_MS
        };
        (now_epoch_ms().saturating_sub(state.fetched_at_ms) < ttl).then(|| state.clone())
    }

    async fn ensure_bootstrap(&self) -> BootstrapState {
        if let Some(state) = self.fresh_bootstrap() {
            return state;
        }
        let _fetching = self.bootstrapping.lock().await;
        // Another request may have fetched it meanwhile.
        if let Some(state) = self.fresh_bootstrap() {
            return state;
        }

        let fetched = self
            .fetch_bootstrap()
            .await
            .unwrap_or_else(|_| BootstrapState {
                visitor_data: None,
                api_key: None,
                client_version: DEFAULT_CLIENT_VERSION.to_string(),
                fetched_at_ms: now_epoch_ms(),
                is_fallback: true,
            });

        if let Ok(mut guard) = self.bootstrap.write() {
            *guard = Some(fetched.clone());
        }
        fetched
    }

    async fn fetch_bootstrap(&self) -> Result<BootstrapState, ProviderError> {
        let request = self.http.client()?.get(&self.music_url);
        let resp = self
            .http
            .send(request.header("Accept-Language", "en-US,en;q=0.9"))
            .await?;
        let html = resp.text().await.map_err(|e| {
            ProviderError::Network(format!("Failed reading YouTube Music page: {e}"))
        })?;

        let visitor_data = extract_ytcfg_str(&html, "VISITOR_DATA");
        let api_key = extract_ytcfg_str(&html, "INNERTUBE_API_KEY");
        Ok(BootstrapState {
            is_fallback: visitor_data.is_none() && api_key.is_none(),
            client_version: extract_ytcfg_str(&html, "INNERTUBE_CLIENT_VERSION")
                .unwrap_or_else(|| DEFAULT_CLIENT_VERSION.to_string()),
            visitor_data,
            api_key,
            fetched_at_ms: now_epoch_ms(),
        })
    }

    pub async fn post_ytm(
        &self,
        endpoint: &str,
        mut payload: Value,
        cookie: Option<&str>,
    ) -> Result<Value, ProviderError> {
        let boot = self.ensure_bootstrap().await;
        let key = boot.api_key.map_or_default(|key| format!("key={key}&"));
        let url = format!(
            "{}/youtubei/v1/{endpoint}?{key}prettyPrint=false",
            self.music_url
        );
        payload["context"] = json!({ "client": {
            "clientName": "WEB_REMIX",
            "clientVersion": boot.client_version,
            "hl": "en",
            "gl": "US",
        } });
        if let Some(visitor) = &boot.visitor_data {
            payload["context"]["client"]["visitorData"] = visitor.as_str().into();
        }

        let mut req = self
            .http
            .client()?
            .post(url)
            .header("Origin", YTM_ORIGIN)
            .header("Referer", format!("{YTM_ORIGIN}/"))
            .header("X-YouTube-Client-Name", "67")
            .header("X-YouTube-Client-Version", &boot.client_version)
            .json(&payload);
        if let Some(visitor) = &boot.visitor_data {
            req = req.header("X-Goog-Visitor-Id", visitor);
        }
        if let Some(cookie) = sent_cookie(cookie) {
            if let Some(signature) = build_sapisidhash_header(&cookie, YTM_ORIGIN) {
                req = req
                    .header("Authorization", signature)
                    .header("X-Origin", YTM_ORIGIN);
            }
            req = req.header("Cookie", cookie);
        }

        let resp = self.http.send(req).await?;
        let status = resp.status();
        if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN) {
            return Err(ProviderError::Auth(format!(
                "YouTube Music rejected the request (HTTP {status})."
            )));
        }
        read_json(resp, "YouTube Music").await
    }

    /// Fallback search via standard `WEB` client when `WEB_REMIX` rejects an anonymous query.
    pub async fn post_web_search(
        &self,
        query: &str,
        cookie: Option<&str>,
    ) -> Result<Value, ProviderError> {
        let payload = json!({
            "context": {
                "client": {
                    "clientName": "WEB",
                    "clientVersion": DEFAULT_WEB_CLIENT_VERSION,
                    "hl": "en",
                    "gl": "US"
                }
            },
            "query": query
        });
        let url = format!("{}/youtubei/v1/search?prettyPrint=false", self.web_url);
        let mut req = self
            .http
            .client()?
            .post(url)
            .header("Origin", YT_ORIGIN)
            .json(&payload);
        if let Some(cookie) = sent_cookie(cookie) {
            req = req.header("Cookie", cookie);
        }
        read_json(self.http.send(req).await?, "YouTube fallback search").await
    }
}

/// The `Cookie` header for a stored cookie, if there is one.
fn sent_cookie(cookie: Option<&str>) -> Option<String> {
    cookie.map(to_cookie_header).filter(|c| !c.is_empty())
}

impl Default for InnerTubeClient {
    fn default() -> Self {
        Self::new()
    }
}

fn extract_ytcfg_str(html: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\":\"");
    let start = html.find(&needle)? + needle.len();
    let rest = &html[start..];
    let end = rest.find('"')?;
    let val = rest[..end].trim();
    (!val.is_empty()).then(|| val.to_string())
}

/// Normalizes either a browser `Cookie` header or Netscape `cookies.txt` lines into a `Cookie` header.
pub fn to_cookie_header(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if !trimmed.contains('\n') && !trimmed.contains('\t') {
        return trimmed
            .strip_prefix("Cookie:")
            .or_else(|| trimmed.strip_prefix("cookie:"))
            .unwrap_or(trimmed)
            .trim()
            .to_string();
    }

    let mut rows: Vec<(CookieDomain, &str, &str)> = Vec::new();
    let mut plain_pairs: Vec<String> = Vec::new();
    for line in trimmed.lines().map(str::trim) {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let columns: Vec<&str> = line.split('\t').map(str::trim).collect();
        if let [domain, _, _, _, _, name, value, ..] = columns[..] {
            if !name.is_empty() {
                rows.push((CookieDomain::of(domain), name, value));
            }
        } else if line.contains('=') {
            plain_pairs.push(line.to_string());
        }
    }

    // Netscape exports often contain both `.google.com` and `.youtube.com` rows with the same
    // cookie name (`SAPISID`, `SID`, …). Sending `.google.com` values to `music.youtube.com` can
    // break `SAPISIDHASH`, so prefer `music.youtube.com` / `youtube.com` rows when present.
    if rows.iter().any(|row| row.0 != CookieDomain::Other) {
        rows.retain(|row| row.0 != CookieDomain::Other);
    }
    let mut chosen: Vec<(CookieDomain, &str, &str)> = Vec::new();
    for row in rows {
        match chosen.iter_mut().find(|(_, name, _)| *name == row.1) {
            Some(existing) if row.0 >= existing.0 => *existing = row,
            Some(_) => {}
            None => chosen.push(row),
        }
    }
    let mut pairs: Vec<String> = chosen
        .into_iter()
        .map(|(_, name, value)| format!("{name}={value}"))
        .collect();
    pairs.extend(plain_pairs);
    pairs.join("; ")
}

/// Where a cookie was set, the least useful first.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum CookieDomain {
    Other,
    YouTube,
    YouTubeMusic,
}

impl CookieDomain {
    fn of(raw: &str) -> Self {
        let domain = raw.trim_start_matches('.').to_ascii_lowercase();
        if domain == "music.youtube.com" {
            Self::YouTubeMusic
        } else if domain == "youtube.com" || domain.ends_with(".youtube.com") {
            Self::YouTube
        } else {
            Self::Other
        }
    }
}

/// Converts a raw cookie string (or Netscape text) into a Netscape `cookies.txt` payload for `yt-dlp`.
pub fn to_netscape_cookies_txt(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.contains('\t') {
        if trimmed.starts_with("# Netscape HTTP Cookie File") {
            return format!("{trimmed}\n");
        }
        return format!("# Netscape HTTP Cookie File\n{trimmed}\n");
    }
    let mut file = "# Netscape HTTP Cookie File\n".to_string();
    for pair in to_cookie_header(trimmed).split(';') {
        let Some((name, value)) = pair.split_once('=') else {
            continue;
        };
        let (name, value) = (name.trim(), value.trim());
        if name.is_empty() {
            continue;
        }
        let secure = if name.starts_with("__Secure-") || name.starts_with("__Host-") {
            "TRUE"
        } else {
            "FALSE"
        };
        file += &format!(".youtube.com\tTRUE\t/\t{secure}\t2147483647\t{name}\t{value}\n");
    }
    file
}

/// Extracts `SAPISID` / `__Secure-3PAPISID` from a normalized `Cookie` header.
pub fn extract_sapisid(cookie_header: &str) -> Option<String> {
    ["SAPISID", "__Secure-3PAPISID", "__Secure-1PAPISID"]
        .into_iter()
        .find_map(|wanted| {
            cookie_header
                .split(';')
                .filter_map(|pair| pair.split_once('='))
                .filter(|(name, _)| name.trim() == wanted)
                .map(|(_, value)| value.trim().to_string())
                .find(|value| !value.is_empty())
        })
}

/// Computes `SAPISIDHASH <ts>_<sha1_hex>` authorization header expected by InnerTube.
pub fn build_sapisidhash_header(cookie_header: &str, origin: &str) -> Option<String> {
    let sapisid = extract_sapisid(cookie_header)?;
    let ts_secs = now_epoch_ms() / 1000;
    let digest = hex::encode(Sha1::digest(format!("{ts_secs} {sapisid} {origin}")));
    Some(format!("SAPISIDHASH {ts_secs}_{digest}"))
}
