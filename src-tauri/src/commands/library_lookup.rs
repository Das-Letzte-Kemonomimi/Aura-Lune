//! Narrow library reads for screens that need some tracks or a few figures, never the whole library.

use super::error::CommandError;
use crate::AppState;
use storage::{LibraryComposition, MixCandidate, TrackRecord};
use tauri::State;

/// Returns the tracks with the given ids, in the order asked for. Ids the library does not hold are left out.
#[tauri::command]
pub async fn get_library_tracks_by_ids(
    track_ids: Vec<i64>,
    state: State<'_, AppState>,
) -> Result<Vec<TrackRecord>, CommandError> {
    let mut found = state.db.get_tracks_with_album_by_ids(&track_ids).await?;
    Ok(track_ids
        .iter()
        .filter_map(|id| found.remove(id).map(|(track, _)| track))
        .collect())
}

/// Finds the track of a file that is known only by its name, or by the end of its path (as in a cue sheet).
#[tauri::command]
pub async fn find_library_track_by_file_name(
    file_name: String,
    state: State<'_, AppState>,
) -> Result<Option<TrackRecord>, CommandError> {
    state
        .db
        .find_track_by_file_name(&file_name)
        .await
        .map_err(CommandError::from)
}

/// Counts the tracks per file format, largest first.
#[tauri::command]
pub async fn get_library_composition(
    state: State<'_, AppState>,
) -> Result<LibraryComposition, CommandError> {
    state
        .db
        .library_composition()
        .await
        .map_err(CommandError::from)
}

/// Lists the tracks with a known tempo or key, for harmonic mixing.
#[tauri::command]
pub async fn list_mix_candidates(
    state: State<'_, AppState>,
) -> Result<Vec<MixCandidate>, CommandError> {
    state
        .db
        .list_mix_candidates()
        .await
        .map_err(CommandError::from)
}
