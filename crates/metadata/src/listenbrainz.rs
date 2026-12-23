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
        let clean_token = token.trim();
        if clean_token.is_empty() {
            return Ok(());
        }

        let payload = SubmitListensRequest {
            listen_type: "playing_now".to_string(),
            payload: vec![ListenItemPayload {
                listened_at: None,
                track_metadata: TrackMetadataPayload {
                    artist_name: artist.to_string(),
                    track_name: title.to_string(),
                    release_name: album.map(|a| a.to_string()),
                    additional_info: AdditionalInfoPayload {
                        duration_ms,
                        ..Default::default()
                    },
                },
            }],
        };

        let url = format!("{}/submit-listens", self.base_url);
        let res = self
            .client()?
            .post(&url)
            .header("Authorization", format!("Token {clean_token}"))
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                ScrobbleError::Network(format!("Failed to send playing_now to ListenBrainz: {e}"))
            })?;

        if res.status().is_success() {
            debug!(
                "Sent the 'playing_now' status to ListenBrainz: {} - {}",
                artist, title
            );
            Ok(())
        } else {
            let status = res.status();
            let text = res.text().await.unwrap_or_default();
            error!(
                "Failed to send playing_now to ListenBrainz ({}): {}",
                status, text
            );
            Err(ScrobbleError::Service(format!(
                "ListenBrainz error ({status}): {text}"
            )))
        }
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
        let clean_token = token.trim();
        if clean_token.is_empty() {
            return Ok(());
        }

        let payload = SubmitListensRequest {
            listen_type: "single".to_string(),
            payload: vec![ListenItemPayload {
                listened_at: Some(listened_at),
                track_metadata: TrackMetadataPayload {
                    artist_name: artist.to_string(),
                    track_name: title.to_string(),
                    release_name: album.map(|a| a.to_string()),
                    additional_info: AdditionalInfoPayload {
                        duration_ms,
                        ..Default::default()
                    },
                },
            }],
        };

        let url = format!("{}/submit-listens", self.base_url);
        let res = self
            .client()?
            .post(&url)
            .header("Authorization", format!("Token {clean_token}"))
            .json(&payload)
            .send()
            .await
            .map_err(|e| {
                ScrobbleError::Network(format!("Failed to send the listen to ListenBrainz: {e}"))
            })?;

        if res.status().is_success() {
            info!(
                "Scrobbled the track to ListenBrainz: {} - {}",
                artist, title
            );
            Ok(())
        } else {
            let status = res.status();
            let text = res.text().await.unwrap_or_default();
            error!("ListenBrainz scrobble error ({}): {}", status, text);
            Err(ScrobbleError::Service(format!(
                "ListenBrainz error ({status}): {text}"
            )))
        }
    }
}
