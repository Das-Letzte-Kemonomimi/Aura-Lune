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

#[derive(Serialize)]
pub struct LastFmAuthUrlResult {
    pub token: String,
    pub auth_url: String,
}

#[derive(Deserialize)]
pub struct LastFmScrobbleRequest {
    session_key: String,
    artist: String,
    track: String,
    album: Option<String>,
    timestamp: Option<u64>,
    duration_sec: Option<u64>,
    api_key: Option<String>,
    api_secret: Option<String>,
}

impl LastFmScrobbleRequest {
    fn track_info(&self) -> LastFmTrackInfo<'_> {
        LastFmTrackInfo {
            artist: &self.artist,
            track: &self.track,
            album: self.album.as_deref(),
            duration_sec: self.duration_sec,
        }
    }

    fn auth(&self) -> LastFmAuthOverride<'_> {
        LastFmAuthOverride {
            api_key: self.api_key.as_deref(),
            api_secret: self.api_secret.as_deref(),
        }
    }
}

#[tauri::command]
pub async fn validate_listenbrainz_token(
    token: String,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    info!("Tauri command: validate_listenbrainz_token");
    Ok(state.listenbrainz.validate_token(&token).await?)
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
    Ok(state
        .listenbrainz
        .submit_playing_now(&token, &artist, &title, album.as_deref(), duration_ms)
        .await?)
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

    Ok(state
        .listenbrainz
        .submit_listen(
            &token,
            &artist,
            &title,
            album.as_deref(),
            listened_at,
            duration_ms,
        )
        .await?)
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
    Ok(state
        .lastfm
        .fetch_session(&token, api_key.as_deref(), api_secret.as_deref())
        .await?)
}

#[tauri::command]
pub async fn lastfm_validate_session(
    session_key: String,
    api_key: Option<String>,
    api_secret: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    info!("Tauri command: lastfm_validate_session");
    Ok(state
        .lastfm
        .validate_session(&session_key, api_key.as_deref(), api_secret.as_deref())
        .await?)
}

#[tauri::command]
pub async fn lastfm_update_now_playing(
    request: LastFmScrobbleRequest,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    Ok(state
        .lastfm
        .update_now_playing(&request.session_key, request.track_info(), request.auth())
        .await?)
}

#[tauri::command]
pub async fn lastfm_scrobble(
    request: LastFmScrobbleRequest,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let heard_at = request
        .timestamp
        .unwrap_or_else(|| crate::clock::since_epoch().as_secs());
    Ok(state
        .lastfm
        .scrobble(
            &request.session_key,
            request.track_info(),
            heard_at,
            request.auth(),
        )
        .await?)
}
