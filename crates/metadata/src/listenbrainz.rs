use crate::ScrobbleError;
use serde::{Deserialize, Serialize};
use tracing::{debug, error, info};

/// Track metadata sent over the ListenBrainz (MetaBrainz) protocol.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdditionalInfoPayload {
    pub media_player: String,
    pub submission_client: String,
    pub submission_client_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recording_mbid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_mbid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
}

impl Default for AdditionalInfoPayload {
    fn default() -> Self {
        Self {
            media_player: "Auralune".to_string(),
            submission_client: "Auralune".to_string(),
            submission_client_version: env!("CARGO_PKG_VERSION").to_string(),
            recording_mbid: None,
            release_mbid: None,
            duration_ms: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackMetadataPayload {
    pub artist_name: String,
    pub track_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_name: Option<String>,
    #[serde(default)]
    pub additional_info: AdditionalInfoPayload,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ListenItemPayload {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub listened_at: Option<u64>,
    pub track_metadata: TrackMetadataPayload,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubmitListensRequest {
    /// Type: "single" (a finished play) or "playing_now" (the track playing now)
    pub listen_type: String,
    pub payload: Vec<ListenItemPayload>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ValidateTokenResponse {
    pub code: Option<i64>,
    pub message: Option<String>,
    pub valid: bool,
    pub user_name: Option<String>,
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

        let body: ValidateTokenResponse = res.json().await.map_err(|e| {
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
        self.submit(
            token,
            None,
            track_payload(artist, title, album, duration_ms),
        )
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
        let track = track_payload(artist, title, album, duration_ms);
        self.submit(token, Some(listened_at), track).await
    }

    /// A finished play when `listened_at` is known, or else the song playing now. Sent once:
    /// repeating a request that timed out could count a play twice.
    async fn submit(
        &self,
        token: &str,
        listened_at: Option<u64>,
        track_metadata: TrackMetadataPayload,
    ) -> Result<(), ScrobbleError> {
        let clean_token = token.trim();
        if clean_token.is_empty() {
            return Ok(());
        }

        let listen_type = if listened_at.is_some() {
            "single"
        } else {
            "playing_now"
        };
        let label = format!(
            "{} - {}",
            track_metadata.artist_name, track_metadata.track_name
        );
        let body = SubmitListensRequest {
            listen_type: listen_type.to_string(),
            payload: vec![ListenItemPayload {
                listened_at,
                track_metadata,
            }],
        };

        let res = self
            .client()?
            .post(format!("{}/submit-listens", self.base_url))
            .header("Authorization", format!("Token {clean_token}"))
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
        if listened_at.is_some() {
            info!("Scrobbled the track to ListenBrainz: {label}");
        } else {
            debug!("Sent the 'playing_now' status to ListenBrainz: {label}");
        }
        Ok(())
    }
}

fn track_payload(
    artist: &str,
    title: &str,
    album: Option<&str>,
    duration_ms: Option<u64>,
) -> TrackMetadataPayload {
    TrackMetadataPayload {
        artist_name: artist.to_string(),
        track_name: title.to_string(),
        release_name: album.map(str::to_string),
        additional_info: AdditionalInfoPayload {
            duration_ms,
            ..Default::default()
        },
    }
}
