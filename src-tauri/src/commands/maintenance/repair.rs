//! Settings → Backup & Reset → Repair: checking and mending the database, the thumbnail cache and
//! doing the analysis of the songs again.

use super::safety_copies::{CopyReason, make_copy_of_damaged};
use crate::AppState;
use crate::commands::backup::InterfacePreferences;
use crate::commands::error::CommandError;
use crate::commands::library::LIBRARY_TAGS_REFRESHED_EVENT;
use crate::media_cache::{clear_thumbnail_cache_files, thumbnail_cache_size};
use std::collections::BTreeSet;
use storage::{AnalysisKind, DatabaseReport};
use tauri::{AppHandle, Emitter, Manager, State};
use tracing::{info, warn};

/// Looks for damage in the database. Changes nothing.
#[tauri::command]
pub async fn check_database(state: State<'_, AppState>) -> Result<DatabaseReport, CommandError> {
    info!("Tauri command: check_database");
    let report = state.db.inspect().await;
    if !report.is_ok() {
        warn!("The database has problems: {report:?}");
    }
    Ok(report)
}

/// Mends the database after keeping a safety copy. Returns what is still wrong afterwards.
#[tauri::command]
pub async fn repair_database(
    interface: InterfacePreferences,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DatabaseReport, CommandError> {
    info!("Tauri command: repair_database");
    let data_dir = app.path().app_data_dir()?;
    let _guard = state.jobs.library.begin().await?;
    make_copy_of_damaged(
        &state.db,
        &data_dir,
        CopyReason::RepairDatabase,
        interface,
        None,
    )
    .await?;
    let repaired = state.db.repair().await;
    let report = state.db.inspect().await;
    let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, 1usize);
    if let Err(e) = repaired {
        warn!("The repair stopped: {e}");
        // With damage left, the report tells the listener more than the error does.
        if report.is_ok() {
            return Err(e.into());
        }
    }
    Ok(report)
}

#[tauri::command]
pub async fn get_thumbnail_cache_size() -> Result<u64, CommandError> {
    Ok(tokio::task::spawn_blocking(thumbnail_cache_size).await?)
}

/// Deletes the small covers and returns the bytes freed.
#[tauri::command]
pub async fn clear_thumbnail_cache() -> Result<u64, CommandError> {
    info!("Tauri command: clear_thumbnail_cache");
    Ok(tokio::task::spawn_blocking(clear_thumbnail_cache_files).await?)
}

/// Forgets the results of these analyses. The background ones start again at once, the others when
/// a song needs them.
#[tauri::command]
pub async fn redo_analysis(
    kinds: BTreeSet<AnalysisKind>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: redo_analysis({kinds:?})");
    state.db.clear_analysis(&kinds).await?;
    if kinds.contains(&AnalysisKind::TempoKey) {
        state.tempo_analysis.wake();
    }
    if kinds.contains(&AnalysisKind::Sound) {
        state.sound_analysis.wake();
    }
    let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, 1usize);
    Ok(())
}
