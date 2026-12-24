use crate::ScrobbleError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use tracing::{debug, error, info, warn};

/// Default Auralune client identifier for the Last.fm 2.0 API.
/// The user can enter their own key and secret in the advanced settings.
pub const DEFAULT_LASTFM_API_KEY: &str = "b25b959554ed76058ac220b7b2e0a026";
pub const DEFAULT_LASTFM_API_SECRET: &str = "425b55779f4227dda7900343f6048563";

use md5::{Digest, Md5};

pub fn md5_hex(data: &[u8]) -> String {
    hex::encode(Md5::digest(data))
}

// =========================================================================
// Last.fm 2.0 API client
// =========================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastFmSession {
    pub username: String,
    pub session_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastFmAuthTokenResponse {
    pub token: String,
}

#[derive(Debug, Clone)]
pub struct LastFmTrackInfo<'a> {
    pub artist: &'a str,
    pub track: &'a str,
    pub album: Option<&'a str>,
    pub duration_sec: Option<u64>,
}

impl<'a> LastFmTrackInfo<'a> {
    fn known_album(&self) -> Option<&'a str> {
        self.album.filter(|album| !album.trim().is_empty())
    }

    fn known_duration(&self) -> Option<u64> {
        self.duration_sec.filter(|&seconds| seconds > 0)
    }
}

#[derive(Debug, Clone, Default)]
pub struct LastFmAuthOverride<'a> {
    pub api_key: Option<&'a str>,
    pub api_secret: Option<&'a str>,
}

#[derive(Clone)]
pub struct LastFmClient {
    http: crate::http::LazyClient,
    base_url: String,
}

impl Default for LastFmClient {
    fn default() -> Self {
        Self::new()
    }
}

impl LastFmClient {
    pub fn new() -> Self {
        Self::with_base_url("https://ws.audioscrobbler.com/2.0/")
    }

    /// A client for another address, for tests.
    pub fn with_base_url(base_url: impl Into<String>) -> Self {
        Self {
            http: crate::http::LazyClient::new(std::time::Duration::from_secs(12)),
            base_url: base_url.into(),
        }
    }

    fn client(&self) -> Result<&reqwest::Client, ScrobbleError> {
        self.http
            .client()
            .map_err(|e| ScrobbleError::Network(format!("Failed to set up the HTTP client: {e}")))
    }

    /// Computes the `api_sig` signature following the Last.fm rules:
    /// 1. Sort the parameters alphabetically by key (skipping format and callback).
    /// 2. Concatenate key + value for each parameter.
    /// 3. Append `api_secret` at the end.
    /// 4. Compute the MD5 hash in hex (lowercase).
    pub fn calculate_signature(&self, params: &BTreeMap<&str, String>, api_secret: &str) -> String {
        let mut pre_hash = String::new();
        for (k, v) in params {
            if *k != "format" && *k != "callback" && *k != "api_sig" {
                pre_hash.push_str(k);
                pre_hash.push_str(v);
            }
        }
        pre_hash.push_str(api_secret);
        md5_hex(pre_hash.as_bytes())
    }

    /// Signs and posts one method call. Sent once: repeating a scrobble that timed out could
    /// count a play twice.
    async fn call(
        &self,
        method: &str,
        auth: LastFmAuthOverride<'_>,
        mut params: BTreeMap<&str, String>,
    ) -> Result<serde_json::Value, ScrobbleError> {
        let key = auth.api_key.unwrap_or(DEFAULT_LASTFM_API_KEY).trim();
        let secret = auth.api_secret.unwrap_or(DEFAULT_LASTFM_API_SECRET).trim();
        params.insert("api_key", key.to_string());
        params.insert("method", method.to_string());
        let signature = self.calculate_signature(&params, secret);
        params.insert("api_sig", signature);
        params.insert("format", "json".to_string());

        let res = self
            .client()?
            .post(&self.base_url)
            .form(&params)
            .send()
            .await
            .map_err(|e| ScrobbleError::Network(format!("Last.fm {method} failed: {e}")))?;
        read_answer(res).await
    }

    /// [`Self::call`] for the methods that only take something in. An accepted request counts even
    /// when the answer is unreadable: reported as failed, the play would be sent again.
    async fn submit(
        &self,
        method: &str,
        auth: LastFmAuthOverride<'_>,
        params: BTreeMap<&str, String>,
    ) -> Result<(), ScrobbleError> {
        match self.call(method, auth, params).await {
            Ok(_) | Err(ScrobbleError::Parse(_)) => Ok(()),
            Err(e) => Err(e),
        }
    }

    /// Fetches a new `auth.getToken` token for authorisation in the browser.
    pub async fn get_auth_token(&self, api_key: Option<&str>) -> Result<String, ScrobbleError> {
        let key = api_key.unwrap_or(DEFAULT_LASTFM_API_KEY).trim();
        let base = self.base_url.trim_end_matches('/');
        let url = format!(
            "{base}/?method=auth.getToken&api_key={}&format=json",
            crate::urlencoding::encode(key)
        );

        let res = self.client()?.get(&url).send().await.map_err(|e| {
            ScrobbleError::Network(format!(
                "Network error while fetching the Last.fm token: {e}"
            ))
        })?;
        let json = read_answer(res).await?;
        json["token"].as_str().map(str::to_string).ok_or_else(|| {
            ScrobbleError::Parse("No 'token' field in the Last.fm response".to_string())
        })
    }

    /// Exchanges the token the user authorised for a permanent `session_key`.
    pub async fn fetch_session(
        &self,
        token: &str,
        api_key: Option<&str>,
        api_secret: Option<&str>,
    ) -> Result<LastFmSession, ScrobbleError> {
        let auth = LastFmAuthOverride {
            api_key,
            api_secret,
        };
        let params = BTreeMap::from([("token", token.trim().to_string())]);
        let json = self.call("auth.getSession", auth, params).await?;
        let field = |name: &str| {
            json["session"][name]
                .as_str()
                .map(str::to_string)
                .ok_or_else(|| ScrobbleError::Parse(format!("No '{name}' in the Last.fm session")))
        };
        Ok(LastFmSession {
            username: field("name")?,
            session_key: field("key")?,
        })
    }

    /// Verifies the session key with a `user.getInfo` request.
    pub async fn validate_session(
        &self,
        session_key: &str,
        api_key: Option<&str>,
        api_secret: Option<&str>,
    ) -> Result<String, ScrobbleError> {
        let clean_sk = session_key.trim();
        if clean_sk.is_empty() {
            return Err(ScrobbleError::Validation(
                "The Last.fm session key must not be empty".to_string(),
            ));
        }

        let auth = LastFmAuthOverride {
            api_key,
            api_secret,
        };
        let params = BTreeMap::from([("sk", clean_sk.to_string())]);
        let json = self.call("user.getInfo", auth, params).await?;
        Ok(json["user"]["name"]
            .as_str()
            .unwrap_or("Last.fm user")
            .to_string())
    }

    /// Sends the "Now Playing" status (the track playing now) to the Last.fm profile.
    pub async fn update_now_playing(
        &self,
        session_key: &str,
        track_info: LastFmTrackInfo<'_>,
        auth: LastFmAuthOverride<'_>,
    ) -> Result<(), ScrobbleError> {
        let clean_sk = session_key.trim();
        if clean_sk.is_empty() {
            return Ok(());
        }

        let mut params = BTreeMap::from([
            ("artist", track_info.artist.to_string()),
            ("track", track_info.track.to_string()),
            ("sk", clean_sk.to_string()),
        ]);
        if let Some(album) = track_info.known_album() {
            params.insert("album", album.to_string());
        }
        if let Some(seconds) = track_info.known_duration() {
            params.insert("duration", seconds.to_string());
        }
        self.submit("track.updateNowPlaying", auth, params)
            .await
            .inspect_err(|e| warn!("Last.fm Now Playing error: {e}"))?;

        debug!(
            "Sent the Now Playing status to Last.fm: {} - {}",
            track_info.artist, track_info.track
        );
        Ok(())
    }

    /// Sends a scrobble (a finished play of a track) to Last.fm.
    pub async fn scrobble(
        &self,
        session_key: &str,
        track_info: LastFmTrackInfo<'_>,
        timestamp: u64,
        auth: LastFmAuthOverride<'_>,
    ) -> Result<(), ScrobbleError> {
        let clean_sk = session_key.trim();
        if clean_sk.is_empty() {
            return Ok(());
        }

        let mut params = BTreeMap::from([
            ("artist[0]", track_info.artist.to_string()),
            ("track[0]", track_info.track.to_string()),
            ("timestamp[0]", timestamp.to_string()),
            ("sk", clean_sk.to_string()),
        ]);
        if let Some(album) = track_info.known_album() {
            params.insert("album[0]", album.to_string());
        }
        if let Some(seconds) = track_info.known_duration() {
            params.insert("duration[0]", seconds.to_string());
        }
        self.submit("track.scrobble", auth, params)
            .await
            .inspect_err(|e| error!("Last.fm scrobble error: {e}"))?;

        info!(
            "Scrobble submitted to Last.fm: {} - {}",
            track_info.artist, track_info.track
        );
        Ok(())
    }
}

/// The JSON of an answer. Last.fm explains a refusal in the body, also of a 4xx answer, so that
/// text comes before the bare status.
async fn read_answer(res: reqwest::Response) -> Result<serde_json::Value, ScrobbleError> {
    let status = res.status();
    let body = res
        .text()
        .await
        .map_err(|e| ScrobbleError::Network(format!("Failed to read the Last.fm answer: {e}")))?;
    let json = serde_json::from_str::<serde_json::Value>(&body);
    if let Ok(json) = &json
        && let Some(code) = json["error"].as_i64()
    {
        let message = json["message"].as_str().unwrap_or("Unknown Last.fm error");
        return Err(ScrobbleError::Service(format!(
            "Last.fm API error {code}: {message}"
        )));
    }
    if !status.is_success() {
        return Err(ScrobbleError::Service(format!(
            "Last.fm returned HTTP error {status}"
        )));
    }
    json.map_err(|e| ScrobbleError::Parse(format!("Failed to parse the Last.fm answer: {e}")))
}
