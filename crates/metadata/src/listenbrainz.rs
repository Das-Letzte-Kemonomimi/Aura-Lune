use crate::ScrobbleError;
use serde::Deserialize;
use serde_json::{Value, json};
use tracing::{error, info};

#[derive(Debug, Deserialize)]
struct TokenCheck {
    message: Option<String>,
    valid: bool,
    user_name: Option<String>,
}

/// The `submit-listens` body: a finished play when `listened_at` is known, or else the song
/// playing now.
pub fn listen_body(
    artist: &str,
    title: &str,
    album: Option<&str>,
    duration_ms: Option<u64>,
    listened_at: Option<u64>,
) -> Value {
    let mut track = json!({
        "artist_name": artist,
        "track_name": title,
        "additional_info": {
            "media_player": "Auralune",
            "submission_client": "Auralune",
            "submission_client_version": env!("CARGO_PKG_VERSION"),
        },
    });
    if let Some(album) = album {
        track["release_name"] = album.into();
    }
    if let Some(duration_ms) = duration_ms {
        track["additional_info"]["duration_ms"] = duration_ms.into();
    }
    match listened_at {
        Some(at) => json!({
            "listen_type": "single",
            "payload": [{ "listened_at": at, "track_metadata": track }],
        }),
        None => json!({
            "listen_type": "playing_now",
            "payload": [{ "track_metadata": track }],
        }),
    }
}

/// ListenBrainz scrobbler client (the open MetaBrainz ecosystem).
#[derive(Clone)]
pub struct ListenBrainzClient {
    http: crate::http::LazyClient,
    base_url: String,
}

impl Default for ListenBrainzClient {
    fn default() -> Self {
        Self::new()
    }
}

impl ListenBrainzClient {
    pub fn new() -> Self {
        let http = crate::http::LazyClient::new(std::time::Duration::from_secs(10));

        Self {
            http,
            base_url: "https://api.listenbrainz.org/1".to_string(),
        }
    }

    fn client(&self) -> Result<&reqwest::Client, ScrobbleError> {
        self.http
            .client()
            .map_err(|e| ScrobbleError::Network(format!("Failed to set up the HTTP client: {e}")))
    }

    /// Verifies the user's token with ListenBrainz and returns the user name.
    pub async fn validate_token(&self, token: &str) -> Result<String, ScrobbleError> {
        let clean_token = token.trim();
        if clean_token.is_empty() {
            return Err(ScrobbleError::Validation(
                "The ListenBrainz token must not be empty".to_string(),
            ));
        }

        let url = format!("{}/validate-token", self.base_url);
        let res = self
            .client()?
            .get(&url)
            .header("Authorization", format!("Token {clean_token}"))
            .send()
            .await
            .map_err(|e| {
                ScrobbleError::Network(format!("Failed to connect to the ListenBrainz server: {e}"))
            })?;

        if !res.status().is_success() {
            return Err(ScrobbleError::Service(format!(
                "Unexpected ListenBrainz HTTP response status: {}",
                res.status()
            )));
        }

        let body: TokenCheck = res.json().await.map_err(|e| {
            ScrobbleError::Parse(format!("Failed to parse the ListenBrainz response: {e}"))
        })?;

        if !body.valid {
            return Err(ScrobbleError::Service(body.message.unwrap_or_else(|| {
                "The ListenBrainz token is invalid or has expired".to_string()
            })));
        }

        Ok(body
            .user_name
            .unwrap_or_else(|| "ListenBrainz user".to_string()))
    }

    /// Sends the "Playing Now" status to ListenBrainz.
    pub async fn submit_playing_now(
        &self,
        token: &str,
        artist: &str,
        title: &str,
        album: Option<&str>,
        duration_ms: Option<u64>,
    ) -> Result<(), ScrobbleError> {
        self.submit(token, listen_body(artist, title, album, duration_ms, None))
            .await
    }

    /// Sends a played track (scrobble) to ListenBrainz.
    pub async fn submit_listen(
        &self,
        token: &str,
        artist: &str,
        title: &str,
        album: Option<&str>,
        listened_at: u64,
        duration_ms: Option<u64>,
    ) -> Result<(), ScrobbleError> {
        let body = listen_body(artist, title, album, duration_ms, Some(listened_at));
        self.submit(token, body).await
    }

    /// Sent once: repeating a request that timed out could count a play twice.
    async fn submit(&self, token: &str, body: Value) -> Result<(), ScrobbleError> {
        let token = token.trim();
        if token.is_empty() {
            return Ok(());
        }
        let listen_type = body["listen_type"].as_str().unwrap_or_default();
        let res = self
            .client()?
            .post(format!("{}/submit-listens", self.base_url))
            .header("Authorization", format!("Token {token}"))
            .json(&body)
            .send()
            .await
            .map_err(|e| {
                ScrobbleError::Network(format!("Failed to send {listen_type} to ListenBrainz: {e}"))
            })?;

        let status = res.status();
        if !status.is_success() {
            let text = res.text().await.unwrap_or_default();
            error!("ListenBrainz refused {listen_type} ({status}): {text}");
            return Err(ScrobbleError::Service(format!(
                "ListenBrainz error ({status}): {text}"
            )));
        }
        info!("ListenBrainz accepted {listen_type}");
        Ok(())
    }
}
