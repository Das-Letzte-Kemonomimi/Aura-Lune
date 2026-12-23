//! Library folders: list, add, remove and the quick check for changes.

use super::error::CommandError;
use super::library::LIBRARY_TAGS_REFRESHED_EVENT;
use super::library_refresh::{
    load_scan_roots, merge_scan_roots, prepare_backup, prune_old_backups, reconcile_library,
    run_refresh, save_scan_roots, validate_library_folder,
};
use crate::AppState;
use library::{RefreshMode, RefreshSummary};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, State};
use tracing::info;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryFolderDto {
    pub path: String,
    pub track_count: u64,
    /// `false` when the folder is gone or empty (an unmounted drive).
    pub available: bool,
}

async fn folder_list(state: &AppState) -> Result<Vec<LibraryFolderDto>, CommandError> {
    let roots = load_scan_roots(&state.db).await;
    let checked = tokio::task::spawn_blocking(move || {
        roots
            .into_iter()
            .map(|root| {
                let available = library::is_folder_available(&root);
                (root.display().to_string(), available)
            })
            .collect::<Vec<_>>()
    })
    .await?;
    let counts: Vec<_> = checked
        .iter()
        .map(|(path, _)| {
            let (db, path) = (state.db.clone(), path.clone());
            tokio::spawn(async move { db.count_tracks_under(&path).await })
        })
        .collect();
    let mut folders = Vec::with_capacity(checked.len());
    for ((path, available), count) in checked.into_iter().zip(counts) {
        let track_count = count.await??.max(0) as u64;
        folders.push(LibraryFolderDto {
            path,
            track_count,
            available,
        });
    }
    Ok(folders)
}

#[tauri::command]
pub async fn list_library_folders(
    state: State<'_, AppState>,
) -> Result<Vec<LibraryFolderDto>, CommandError> {
    folder_list(&state).await
}

/// Stores the folder without scanning it: the caller follows up with `check_library_folders`.
/// A folder inside a stored one changes nothing.
#[tauri::command]
pub async fn add_library_folder(
    path: String,
    state: State<'_, AppState>,
) -> Result<Vec<LibraryFolderDto>, CommandError> {
    let requested = PathBuf::from(path);
    let canonical =
        tokio::task::spawn_blocking(move || validate_library_folder(&requested)).await??;
    info!("Adding library folder {}", canonical.display());
    let roots = merge_scan_roots(load_scan_roots(&state.db).await, canonical);
    save_scan_roots(&state.db, &roots).await?;
    state.jobs.watched_folders_changed.notify_one();
    folder_list(&state).await
}

/// Drops a stored folder and forgets its tracks (the files stay). Only exact entries of the
/// stored list are accepted, so the UI cannot name an arbitrary path.
#[tauri::command]
pub async fn remove_library_folder(
    path: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    let job = state.jobs.library.clone();
    let removed = {
        let _guard = job.lock.lock().await;
        let mut roots = load_scan_roots(&state.db).await;
        let Some(index) = roots.iter().position(|r| r == Path::new(&path)) else {
            return Err(CommandError::not_found(format!(
                "Not a library folder: {path}"
            )));
        };
        let root = roots.remove(index);
        let backup = prepare_backup(&app).await?;
        state.db.library_backup_into(&backup).await?;
        prune_old_backups(&backup).await?;
        let removed = library::remove_folder(&state.db, &root).await?;
        save_scan_roots(&state.db, &roots).await?;
        state.jobs.watched_folders_changed.notify_one();
        removed
    };
    reconcile_library(&state).await;
    let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, removed);
    Ok(removed)
}

/// Quick check: reads only new and changed files of the library folders. Waits for a running
/// library job instead of failing, so a folder added meanwhile is still picked up.
#[tauri::command]
pub async fn check_library_folders(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<RefreshSummary, CommandError> {
    let job = state.jobs.library.clone();
    let _guard = job.lock.lock().await;
    run_refresh(RefreshMode::Quick, &app, &state).await
}
