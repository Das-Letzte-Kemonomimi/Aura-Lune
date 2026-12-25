//! YouTube Music InnerTube HTTP client (`VisitorData` guest bootstrap + `SAPISIDHASH` auth).

use crate::ProviderError;
use crate::shared::{ProviderHttp, now_epoch_ms};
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
        let resp = self
            .http
            .send(
                self.http
                    .client()?
                    .get(&self.music_url)
                    .header("Accept-Language", "en-US,en;q=0.9"),
            )
            .await?;
        let html = resp.text().await.map_err(|e| {
            ProviderError::Network(format!("Failed reading YouTube Music page: {e}"))
        })?;

        let visitor_data = extract_ytcfg_str(&html, "VISITOR_DATA");
        let api_key = extract_ytcfg_str(&html, "INNERTUBE_API_KEY");
        let is_fallback = visitor_data.is_none() && api_key.is_none();

        Ok(BootstrapState {
            visitor_data,
            api_key,
            client_version: extract_ytcfg_str(&html, "INNERTUBE_CLIENT_VERSION")
                .unwrap_or_else(|| DEFAULT_CLIENT_VERSION.to_string()),
            fetched_at_ms: now_epoch_ms(),
            is_fallback,
        })
    }

    pub async fn post_ytm(
        &self,
        endpoint: &str,
        mut payload: Value,
        cookie: Option<&str>,
    ) -> Result<Value, ProviderError> {
        let boot = self.ensure_bootstrap().await;
        let base = &self.music_url;
        let url = match boot.api_key.as_deref() {
            Some(key) => format!("{base}/youtubei/v1/{endpoint}?key={key}&prettyPrint=false"),
            None => format!("{base}/youtubei/v1/{endpoint}?prettyPrint=false"),
        };

        if let Some(obj) = payload.as_object_mut() {
            let mut client = json!({
                "clientName": "WEB_REMIX",
                "clientVersion": boot.client_version,
                "hl": "en",
                "gl": "US",
            });
            if let Some(vd) = boot.visitor_data.as_deref() {
                client["visitorData"] = Value::String(vd.to_string());
            }
            obj.insert("context".to_string(), json!({ "client": client }));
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

        if let Some(vd) = boot.visitor_data.as_deref() {
            req = req.header("X-Goog-Visitor-Id", vd);
        }
        if let Some(raw_cookie) = cookie.map(str::trim).filter(|c| !c.is_empty()) {
            let header_cookie = to_cookie_header(raw_cookie);
            if !header_cookie.is_empty() {
                if let Some(auth_hdr) = build_sapisidhash_header(&header_cookie, YTM_ORIGIN) {
                    req = req
                        .header("Authorization", auth_hdr)
                        .header("X-Origin", YTM_ORIGIN);
                }
                req = req.header("Cookie", header_cookie);
            }
        }

        let resp = self.http.send(req).await?;
        let status = resp.status();
        if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
            return Err(ProviderError::Auth(format!(
                "YouTube Music rejected the request (HTTP {status})."
            )));
        }
        if !status.is_success() {
            return Err(ProviderError::Network(format!(
                "YouTube Music returned HTTP {status}."
            )));
        }
        resp.json::<Value>()
            .await
            .map_err(|e| ProviderError::Network(format!("Invalid YouTube Music JSON: {e}")))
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
        let mut req = self
            .http
            .client()?
            .post(format!(
                "{}/youtubei/v1/search?prettyPrint=false",
                self.web_url
            ))
            .header("Origin", YT_ORIGIN)
            .json(&payload);

        if let Some(raw_cookie) = cookie.map(str::trim).filter(|c| !c.is_empty()) {
            let header_cookie = to_cookie_header(raw_cookie);
            if !header_cookie.is_empty() {
                req = req.header("Cookie", header_cookie);
            }
        }

        let resp = self.http.send(req).await?;
        let status = resp.status();
        if !status.is_success() {
            return Err(ProviderError::Network(format!(
                "YouTube fallback search returned HTTP {status}."
            )));
        }
        resp.json::<Value>()
            .await
            .map_err(|e| ProviderError::Network(format!("Invalid YouTube JSON: {e}")))
    }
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

    // Netscape exports often contain both `.google.com` and `.youtube.com` rows with the same
    // cookie name (`SAPISID`, `SID`, …). Sending `.google.com` values to `music.youtube.com` can
    // break `SAPISIDHASH`, so prefer `music.youtube.com` / `youtube.com` rows when present.
    let mut netscape_rows: Vec<(u8, String, String)> = Vec::new();
    let mut fallback_pairs: Vec<String> = Vec::new();
    let mut has_youtube_domain = false;

    for line in trimmed.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() >= 7 {
            let domain = cols[0].trim().trim_start_matches('.').to_ascii_lowercase();
            let name = cols[5].trim();
            let value = cols[6].trim();
            if name.is_empty() {
                continue;
            }
            let priority = if domain == "music.youtube.com" {
                3
            } else if domain == "youtube.com" || domain.ends_with(".youtube.com") {
                2
            } else {
                1
            };
            if priority >= 2 {
                has_youtube_domain = true;
            }
            netscape_rows.push((priority, name.to_string(), value.to_string()));
        } else if line.contains('=') {
            fallback_pairs.push(line.to_string());
        }
    }

    if netscape_rows.is_empty() {
        return fallback_pairs.join("; ");
    }

    let mut chosen: Vec<(u8, String, String)> = Vec::new();
    for (priority, name, value) in netscape_rows {
        if has_youtube_domain && priority < 2 {
            continue;
        }
        if let Some(existing) = chosen.iter_mut().find(|(_, n, _)| *n == name) {
            if priority >= existing.0 {
                *existing = (priority, name, value);
            }
        } else {
            chosen.push((priority, name, value));
        }
    }

    let mut pairs: Vec<String> = chosen
        .into_iter()
        .map(|(_, name, value)| format!("{name}={value}"))
        .collect();
    pairs.extend(fallback_pairs);
    pairs.join("; ")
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
    let header = to_cookie_header(trimmed);
    let mut lines = vec!["# Netscape HTTP Cookie File".to_string()];
    for pair in header.split(';') {
        let Some((k, v)) = pair.trim().split_once('=') else {
            continue;
        };
        let key = k.trim();
        let val = v.trim();
        if key.is_empty() {
            continue;
        }
        let secure = if key.starts_with("__Secure-") || key.starts_with("__Host-") {
            "TRUE"
        } else {
            "FALSE"
        };
        lines.push(format!(
            ".youtube.com\tTRUE\t/\t{secure}\t2147483647\t{key}\t{val}"
        ));
    }
    lines.join("\n") + "\n"
}

/// Extracts `SAPISID` / `__Secure-3PAPISID` from a normalized `Cookie` header.
pub fn extract_sapisid(cookie_header: &str) -> Option<String> {
    for target in ["SAPISID", "__Secure-3PAPISID", "__Secure-1PAPISID"] {
        for part in cookie_header.split(';') {
            if let Some((k, v)) = part.trim().split_once('=')
                && k.trim() == target
            {
                let val = v.trim();
                if !val.is_empty() {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

/// Computes `SAPISIDHASH <ts>_<sha1_hex>` authorization header expected by InnerTube.
pub fn build_sapisidhash_header(cookie_header: &str, origin: &str) -> Option<String> {
    let sapisid = extract_sapisid(cookie_header)?;
    let ts_secs = now_epoch_ms() / 1000;
    let mut hasher = Sha1::new();
    hasher.update(format!("{ts_secs} {sapisid} {origin}").as_bytes());
    let digest = hex::encode(hasher.finalize());
    Some(format!("SAPISIDHASH {ts_secs}_{digest}"))
}
