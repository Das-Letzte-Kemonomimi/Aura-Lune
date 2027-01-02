//! Songs that are in the library more than once: finding them and merging the copies.

use super::error::CommandError;
use super::library::LIBRARY_TAGS_REFRESHED_EVENT;
use super::library_refresh::{ProgressEmitter, load_scan_roots, prepare_backup, prune_old_backups};
use super::queue::relink_queue_after_merges;
use crate::AppState;
use library::{DuplicateGroup, DuplicateMergeSummary, SongMerge};
use tauri::{AppHandle, Emitter, State};
use tracing::info;

/// Songs that are in the library more than once, by artist and title.
#[tauri::command]
pub async fn find_duplicate_tracks(
    state: State<'_, AppState>,
) -> Result<Vec<DuplicateGroup>, CommandError> {
    Ok(library::find_duplicates(&state.db).await?)
}

/// Merges the copies of each song into the track to keep. The files stay on disk (ADR 0002).
/// Reports its progress like a library refresh, and `cancel_library_job` stops it.
#[tauri::command]
pub async fn merge_duplicate_tracks(
    songs: Vec<SongMerge>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DuplicateMergeSummary, CommandError> {
    info!(
        "Tauri command: merge_duplicate_tracks({} songs)",
        songs.len()
    );
    let job = state.jobs.library.clone();
    let _guard = job.begin().await?;
    let cancel = job.reset_cancel();
    let roots = load_scan_roots(&state.db).await;
    let backup = prepare_backup(&app).await?;
    let emitter = ProgressEmitter::new(app.clone(), job.clone());
    let result = library::merge_duplicates(&state.db, &roots, songs, &backup, &cancel, |p| {
        emitter.publish(p);
    })
    .await;
    emitter.finish();
    relink_queue_after_merges(&state).await;
    // A failure halfway has merged songs as well.
    if !matches!(&result, Ok(summary) if summary.merged.is_empty()) {
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, 1usize);
    }
    prune_old_backups(&backup).await?;
    result.map_err(|e| CommandError::from(e).context("Merging duplicates failed"))
}
