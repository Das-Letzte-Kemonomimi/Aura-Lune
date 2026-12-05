//! Commands for managing the music library, indexing, statistics and track metadata.

use super::error::CommandError;
use crate::AppState;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use storage::{AlbumRecord, DuplicateGroup, TrackRecord};
use tauri::{AppHandle, Emitter, State};
use tracing::{info, warn};

/// Emitted whenever background backfill, a library scan, or tag edits update track genres/tags.
pub const LIBRARY_TAGS_REFRESHED_EVENT: &str = "auralune://library-tags-refreshed";

#[derive(Default)]
pub struct TagRefreshState {
    pub lock: tokio::sync::Mutex<()>,
    pub initial_done: std::sync::atomic::AtomicBool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanSummaryDto {
    pub total_files_found: usize,
    pub new_or_updated_tracks: usize,
    pub skipped_unchanged: usize,
    pub errors: usize,
}

#[tauri::command]
pub async fn scan_library(
    folder_path: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ScanSummaryDto, CommandError> {
    if folder_path.trim().is_empty() {
        return Err(CommandError::validation("The scan path must not be empty"));
    }

    info!("Library scan started for: {}", folder_path);
    let summary = state
        .scanner
        .scan_directory(&folder_path, &state.db)
        .await?;
    super::library_refresh::remember_scan_root(&state.db, &folder_path).await;
    super::library_refresh::reconcile_library(&state).await;
    state.cover_sync.notify.notify_one();

    if summary.new_or_updated_tracks > 0 {
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, summary.new_or_updated_tracks);
    }
    Ok(ScanSummaryDto {
        total_files_found: summary.total_files_found,
        new_or_updated_tracks: summary.new_or_updated_tracks,
        skipped_unchanged: summary.skipped_unchanged,
        errors: summary.errors,
    })
}

#[tauri::command]
pub async fn scan_paths(
    paths: Vec<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ScanSummaryDto, CommandError> {
    if paths.is_empty() {
        return Ok(ScanSummaryDto {
            total_files_found: 0,
            new_or_updated_tracks: 0,
            skipped_unchanged: 0,
            errors: 0,
        });
    }

    info!("Scanning {} specific paths", paths.len());
    let path_bufs: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    let summary = state.scanner.scan_paths(&path_bufs, &state.db).await?;
    // A scanned directory becomes a library folder; single files are ignored.
    for path in &paths {
        super::library_refresh::remember_scan_root(&state.db, path).await;
    }
    super::library_refresh::reconcile_library(&state).await;
    state.cover_sync.notify.notify_one();

    if summary.new_or_updated_tracks > 0 {
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, summary.new_or_updated_tracks);
    }
    Ok(ScanSummaryDto {
        total_files_found: summary.total_files_found,
        new_or_updated_tracks: summary.new_or_updated_tracks,
        skipped_unchanged: summary.skipped_unchanged,
        errors: summary.errors,
    })
}

#[tauri::command]
pub async fn get_library_tracks(
    state: State<'_, AppState>,
) -> Result<Vec<TrackRecord>, CommandError> {
    state.db.list_tracks().await.map_err(CommandError::from)
}

/// Runs the one-shot startup tag refresh for tracks scanned before `CURRENT_TAG_VERSION` (e.g. genres).
pub async fn run_startup_tag_refresh(state: &AppState, app_handle: &AppHandle) {
    let _guard = state.tag_refresh.lock.lock().await;
    if state.tag_refresh.initial_done.load(Ordering::Acquire) {
        return;
    }
    match state.scanner.refresh_outdated_tags(&state.db).await {
        Ok(updated) => {
            state
                .tag_refresh
                .initial_done
                .store(true, Ordering::Release);
            if updated > 0 {
                let _ = app_handle.emit(LIBRARY_TAGS_REFRESHED_EVENT, updated);
            }
        }
        Err(err) => {
            state
                .tag_refresh
                .initial_done
                .store(true, Ordering::Release);
            warn!("Startup library tag refresh failed: {err}");
        }
    }
}

/// Ensures any pre-update tracks have their tags (genres) refreshed before querying Recap & Stats.
pub async fn ensure_library_tags_refreshed(state: &AppState) {
    if state.tag_refresh.initial_done.load(Ordering::Acquire) {
        return;
    }
    let _guard = state.tag_refresh.lock.lock().await;
    if state.tag_refresh.initial_done.load(Ordering::Acquire) {
        return;
    }
    if let Err(err) = state.scanner.refresh_outdated_tags(&state.db).await {
        warn!("On-demand library tag refresh failed: {err}");
    }
    state
        .tag_refresh
        .initial_done
        .store(true, Ordering::Release);
}

#[tauri::command]
pub async fn get_library_albums(
    state: State<'_, AppState>,
) -> Result<Vec<AlbumRecord>, CommandError> {
    let started = std::time::Instant::now();
    let mut albums = state.db.list_albums().await?;
    for album in &mut albums {
        album.cover_path = album
            .cover_path
            .as_deref()
            .and_then(|cp| crate::media_protocol::album_cover_url_opt(album.id, cp));
    }
    info!(
        "get_library_albums mapped {} albums in {:?}",
        albums.len(),
        started.elapsed()
    );
    Ok(albums)
}

#[tauri::command]
pub async fn toggle_favorite(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    state
        .db
        .toggle_favorite(track_id)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn set_track_rating(
    track_id: i64,
    rating: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .db
        .set_track_rating(track_id, rating)
        .await
        .map_err(CommandError::from)
}

/// Deletes every recorded play (events and legacy history). Lifetime per-track counters stay.
#[tauri::command]
pub async fn clear_listening_history(state: State<'_, AppState>) -> Result<(), CommandError> {
    state
        .db
        .clear_listening_history()
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn reset_track_plays(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .db
        .reset_track_plays(track_id)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn find_duplicate_tracks(
    state: State<'_, AppState>,
) -> Result<Vec<DuplicateGroup>, CommandError> {
    state
        .db
        .find_duplicate_tracks()
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn delete_track_record(
    track_id: i64,
    delete_file: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    if delete_file {
        if let Some(track) = state.db.get_track_by_id(track_id).await? {
            // Delete the record only after the file was deleted, otherwise the UI would report
            // success while the file stays on disk (and comes back on the next scan).
            let p = audio_engine::uri::local_path(&track.path);
            match tokio::fs::remove_file(&p).await {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => {
                    return Err(CommandError::from(e)
                        .context(format!("Failed to delete the file {}", p.display())));
                }
            }
        }
    }
    state
        .db
        .delete_track(track_id)
        .await
        .map_err(CommandError::from)
}
