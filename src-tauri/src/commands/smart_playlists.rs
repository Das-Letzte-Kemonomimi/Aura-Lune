//! Smart playlists: saved rules that pick library tracks.

use super::error::CommandError;
use crate::AppState;
use domain::smart_playlist::{SmartPlaylist, SmartRules};
use tauri::State;
use tracing::info;

#[tauri::command]
pub async fn list_smart_playlists(
    state: State<'_, AppState>,
) -> Result<Vec<SmartPlaylist>, CommandError> {
    state
        .db
        .list_smart_playlists()
        .await
        .map_err(CommandError::from)
}

/// Creates a smart playlist (no `id`) or replaces one. Returns its id.
#[tauri::command]
pub async fn save_smart_playlist(
    id: Option<i64>,
    name: String,
    rules: SmartRules,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    info!("Tauri command: save_smart_playlist('{name}')");
    state
        .db
        .save_smart_playlist(id, &name, &rules)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn delete_smart_playlist(
    id: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: delete_smart_playlist({id})");
    state
        .db
        .delete_smart_playlist(id)
        .await
        .map_err(CommandError::from)
}

/// Counts the library tracks the rules pick right now, for the preview in the editor. The rules need not be saved.
#[tauri::command]
pub async fn count_smart_playlist_matches(
    rules: SmartRules,
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    Ok(state.db.smart_playlist_track_ids(&rules, now).await?.len())
}
