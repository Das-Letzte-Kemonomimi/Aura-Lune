//! ListenBrainz and Last.fm scrobbling commands.

use super::super::error::CommandError;
use crate::AppState;
use metadata::{LastFmAuthOverride, LastFmSession, LastFmTrackInfo};
use serde::{Deserialize, Serialize};
use tauri::State;
use tracing::info;

#[cfg(test)]
#[path = "scrobbling_test.rs"]
mod tests;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastFmAuthUrlResult {
    pub token: String,
    pub auth_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastFmScrobbleRequest {
    pub session_key: String,
    pub artist: String,
    pub track: String,
    pub album: Option<String>,
    pub timestamp: Option<u64>,
    pub duration_sec: Option<u64>,
    pub api_key: Option<String>,
    pub api_secret: Option<String>,
}

#[tauri::command]
pub async fn validate_listenbrainz_token(
    token: String,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    info!("Tauri command: validate_listenbrainz_token");
    state
        .listenbrainz
        .validate_token(&token)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn submit_listenbrainz_playing_now(
    token: String,
    artist: String,
    title: String,
    album: Option<String>,
    duration_ms: Option<u64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .listenbrainz
        .submit_playing_now(&token, &artist, &title, album.as_deref(), duration_ms)
        .await
        .map_err(CommandError::from)
}

/// When a song was heard, in Unix seconds: now unless a time that is not in the future is given.
fn listen_time(listened_at: Option<u64>, now: u64) -> u64 {
    listened_at.map_or(now, |heard_at| heard_at.min(now))
}

/// Records a finished play. A repeated try passes the same `listened_at` (Unix seconds) again.
#[tauri::command]
pub async fn submit_listenbrainz_listen(
    token: String,
    artist: String,
    title: String,
    album: Option<String>,
    duration_ms: Option<u64>,
    listened_at: Option<u64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let listened_at = listen_time(listened_at, crate::clock::since_epoch().as_secs());

    state
        .listenbrainz
        .submit_listen(
            &token,
            &artist,
            &title,
            album.as_deref(),
            listened_at,
            duration_ms,
        )
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn lastfm_get_auth_url(
    api_key: Option<String>,
    state: State<'_, AppState>,
) -> Result<LastFmAuthUrlResult, CommandError> {
    info!("Tauri command: lastfm_get_auth_url");
    let key = api_key
        .as_deref()
        .unwrap_or(metadata::DEFAULT_LASTFM_API_KEY);
    let token = state.lastfm.get_auth_token(Some(key)).await?;
    let auth_url = format!(
        "https://www.last.fm/api/auth/?api_key={}&token={}",
        metadata::urlencoding::encode(key),
        metadata::urlencoding::encode(&token)
    );
    Ok(LastFmAuthUrlResult { token, auth_url })
}

#[tauri::command]
pub async fn lastfm_fetch_session(
    token: String,
    api_key: Option<String>,
    api_secret: Option<String>,
    state: State<'_, AppState>,
) -> Result<LastFmSession, CommandError> {
    info!("Tauri command: lastfm_fetch_session");
    state
        .lastfm
        .fetch_session(&token, api_key.as_deref(), api_secret.as_deref())
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn lastfm_validate_session(
    session_key: String,
    api_key: Option<String>,
    api_secret: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    info!("Tauri command: lastfm_validate_session");
    state
        .lastfm
        .validate_session(&session_key, api_key.as_deref(), api_secret.as_deref())
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn lastfm_update_now_playing(
    request: LastFmScrobbleRequest,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let track_info = LastFmTrackInfo {
        artist: &request.artist,
        track: &request.track,
        album: request.album.as_deref(),
        duration_sec: request.duration_sec,
    };
    let auth = LastFmAuthOverride {
        api_key: request.api_key.as_deref(),
        api_secret: request.api_secret.as_deref(),
    };
    state
        .lastfm
        .update_now_playing(&request.session_key, track_info, auth)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn lastfm_scrobble(
    request: LastFmScrobbleRequest,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let track_info = LastFmTrackInfo {
        artist: &request.artist,
        track: &request.track,
        album: request.album.as_deref(),
        duration_sec: request.duration_sec,
    };
    let auth = LastFmAuthOverride {
        api_key: request.api_key.as_deref(),
        api_secret: request.api_secret.as_deref(),
    };
    let ts = request
        .timestamp
        .unwrap_or_else(|| crate::clock::since_epoch().as_secs());
    state
        .lastfm
        .scrobble(&request.session_key, track_info, ts, auth)
        .await
        .map_err(CommandError::from)
}
