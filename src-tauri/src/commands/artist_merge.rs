//! Merging artists by hand ("Same artist as…"), and undoing it.

use super::error::CommandError;
use crate::AppState;
use storage::MergedArtist;
use tauri::State;

/// Every artist merged by hand and the one it is shown as, oldest merge first.
#[tauri::command]
pub async fn list_merged_artists(
    state: State<'_, AppState>,
) -> Result<Vec<MergedArtist>, CommandError> {
    Ok(state.db.list_merged_artists().await?)
}

/// Lists an artist under another one from now on. Files and their tags stay as they are.
#[tauri::command]
pub async fn merge_artists(
    state: State<'_, AppState>,
    name: String,
    into: String,
) -> Result<(), CommandError> {
    let _guard = library_lock(&state)?;
    state.db.merge_artists(&name, &into).await?;
    state.db.reconcile_library().await?;
    Ok(())
}

/// Undoes [`merge_artists`] for one artist.
#[tauri::command]
pub async fn unmerge_artist(state: State<'_, AppState>, name: String) -> Result<(), CommandError> {
    let _guard = library_lock(&state)?;
    state.db.unmerge_artist(&name).await?;
    state.db.reconcile_library().await?;
    Ok(())
}

/// A scan can take minutes, so the listener is told instead of kept waiting.
fn library_lock(state: &AppState) -> Result<tokio::sync::MutexGuard<'_, ()>, CommandError> {
    state.jobs.library.lock.try_lock().map_err(|_| {
        CommandError::validation("The library is being scanned. Try again when it has finished")
    })
}
