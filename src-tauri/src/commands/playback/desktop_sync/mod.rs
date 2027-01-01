mod discord_covers;
mod host_bridge;
mod mpris;

use super::super::error::CommandError;
use super::super::paths::is_web_url;
use crate::AppState;
use audio_engine::sync::{LockExt, RwLockExt};
use domain::PlaybackState;
use domain::queue::QueueItem;
use std::sync::Arc;
use tauri::State;
use tracing::info;

pub use discord_covers::*;
use discord_covers::{SongSource, lookup_discord_cached_art, show_song};
pub use host_bridge::*;
use mpris::ParsedMetadataKeys;
pub use mpris::*;
pub(crate) use mpris::{cover_key, parse_discord_metadata_keys};

/// Synchronizes playback state changes to desktop integrations (MPRIS D-Bus and Discord RPC).
pub fn sync_desktop_playback_state(state: &AppState, new_state: PlaybackState) {
    state
        .integrations
        .media_controls
        .update_playback_status(new_state);

    let Some(discord) = &state.integrations.discord_rpc else {
        return;
    };

    if new_state == PlaybackState::Stopped {
        discord.clear_activity();
        return;
    }

    let pos = state.engine.position().map_or(0, |p| p.as_millis() as u64);
    let dur = state.engine.duration().map_or(0, |d| d.as_millis() as u64);
    discord.update_playback_status(new_state, pos, dur);
}

pub fn normalize_art_url(art_url: Option<&str>) -> Option<String> {
    let url = art_url?.trim();
    if url.is_empty() || url.starts_with("data:") {
        return None;
    }
    if is_web_url(url) {
        return Some(url.to_string());
    }
    // The local cover goes to the desktop shell (MPRIS): existing image files only.
    let path = super::super::paths::ensure_readable(
        &audio_engine::uri::local_path(url),
        super::super::paths::IMAGE_EXTENSIONS,
    )
    .ok()?;
    Some(audio_engine::uri::media_uri(&path.to_string_lossy()))
}

/// Resolves media-protocol cover URLs (at `768` px thumbnail resolution) or HTTP(S)/local paths
/// to an MPRIS/SMTC-compatible URI (`file://` or `http(s)://`), dropping `data:` URIs.
pub async fn resolve_art_url_for_mpris(state: &AppState, art_url: Option<&str>) -> Option<String> {
    let url = art_url?.trim();
    if url.is_empty() || url.starts_with("data:") {
        return None;
    }
    if crate::media_protocol::is_media_url(url) {
        let route = crate::media_protocol::parse_media_route(url)?;
        let path = crate::media_protocol::resolve_cover_thumbnail_path(
            state,
            &route,
            Some(crate::media_protocol::LARGE_COVER_SIZE),
        )
        .await?;
        return Some(audio_engine::uri::media_uri(&path.to_string_lossy()));
    }
    let url = url.to_string();
    tokio::task::spawn_blocking(move || normalize_art_url(Some(&url)))
        .await
        .ok()
        .flatten()
}
