//! Song credits and connections (writers, producers, covers, samples).

use super::error::CommandError;
use crate::AppState;
use domain::credits::{LinkedCredits, link_to_library};
use serde::Serialize;
use tauri::State;
use tracing::info;

#[derive(Debug, Serialize)]
pub struct SongCreditsDto {
    pub track_id: i64,
    /// Unix seconds of the MusicBrainz lookup the data came from.
    pub fetched_at: i64,
    #[serde(flatten)]
    pub credits: LinkedCredits,
}

/// Credits of a library track, linked to the other tracks in the library. Looks the song up on
/// MusicBrainz the first time (and when `refresh` is set); later calls use the cached answer.
#[tauri::command]
pub async fn get_song_credits(
    track_id: i64,
    refresh: bool,
    state: State<'_, AppState>,
) -> Result<SongCreditsDto, CommandError> {
    let track = state
        .db
        .get_track_by_id(track_id)
        .await?
        .ok_or_else(|| CommandError::not_found(format!("Track {track_id} not found")))?;
    let cached = match refresh {
        true => None,
        false => {
            state
                .db
                .track_credits(track_id, &track.title, &track.artist)
                .await?
        }
    };
    let (credits, fetched_at) = match cached {
        Some(cached) => cached,
        None => {
            info!("Looking up credits for track {track_id} on MusicBrainz");
            let duration_ms = u64::try_from(track.duration_ms).ok().filter(|ms| *ms > 0);
            let credits = state
                .mb
                .song_credits(&track.title, &track.artist, duration_ms)
                .await?;
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs() as i64;
            state
                .db
                .save_track_credits(track_id, &track.title, &track.artist, &credits, now)
                .await?;
            (credits, now)
        }
    };
    let library = if credits.people.is_empty() && credits.connections.is_empty() {
        Vec::new()
    } else {
        state.db.library_songs().await?
    };
    // Compares the tags of every track.
    let credits =
        tokio::task::spawn_blocking(move || link_to_library(&credits, &library, track_id)).await?;
    Ok(SongCreditsDto {
        track_id,
        fetched_at,
        credits,
    })
}
