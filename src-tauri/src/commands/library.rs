//! Commands for managing the music library, indexing, statistics and track metadata.

use super::error::CommandError;
use super::library_refresh::{reconcile_library_incremental_unlocked, ProgressEmitter};
use crate::AppState;
use domain::queue::QueueItem;
use library::ScanOptions;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use storage::{
    AlbumRecord, AlbumWithStatsRecord, DuplicateGroup, LibrarySummary, LibraryTrackPage,
    LibraryTrackQuery, TrackRecord,
};
use tauri::{AppHandle, Emitter, State};
use tracing::{info, warn};

const MAX_SHUFFLE_QUEUE_ITEMS: u32 = 2000;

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
    #[serde(default)]
    pub cancelled: bool,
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

    let job = state.jobs.library.clone();
    let _guard = job.lock.lock().await;
    let cancel = job.reset_cancel();
    let emitter = Arc::new(ProgressEmitter::new(app.clone(), job.clone()));
    emitter.publish_phase("walking", 0, 0);

    let walk_emitter = Arc::clone(&emitter);
    let read_emitter = Arc::clone(&emitter);
    let options = ScanOptions {
        force: false,
        remove_stale: true,
        progress: Some(Arc::new(move |p| {
            read_emitter.publish_phase("reading-tags", p.processed, p.total);
        })),
        cancel: Some(cancel),
        on_walk_progress: Some(Arc::new(move |found| {
            walk_emitter.publish_phase("walking", found, 0);
        })),
    };

    info!("Library scan started for: {}", folder_path);
    let result = state
        .scanner
        .scan_directory_detailed(&folder_path, &state.db, &options)
        .await;
    emitter.finish();
    let (summary, touched_ids) = result?;

    if !summary.cancelled {
        super::library_refresh::remember_scan_root(&state.db, &folder_path).await;
        state.jobs.watched_folders_changed.notify_one();
    }
    if summary.new_or_updated_tracks > 0 || summary.removed_stale > 0 {
        if summary.removed_stale > 0 {
            let _ = state.db.reconcile_albums().await;
            let _ = state.db.reconcile_artists().await;
        } else {
            reconcile_library_incremental_unlocked(&state, &touched_ids).await;
        }
        state.jobs.cover_sync.notify.notify_one();
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, summary.new_or_updated_tracks);
    }
    Ok(ScanSummaryDto {
        total_files_found: summary.total_files_found,
        new_or_updated_tracks: summary.new_or_updated_tracks,
        skipped_unchanged: summary.skipped_unchanged,
        errors: summary.errors,
        cancelled: summary.cancelled,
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
            cancelled: false,
        });
    }

    let job = state.jobs.library.clone();
    let _guard = job.lock.lock().await;
    let cancel = job.reset_cancel();
    let emitter = Arc::new(ProgressEmitter::new(app.clone(), job.clone()));
    emitter.publish_phase("walking", 0, 0);

    let walk_emitter = Arc::clone(&emitter);
    let read_emitter = Arc::clone(&emitter);
    let options = ScanOptions {
        force: false,
        remove_stale: true,
        progress: Some(Arc::new(move |p| {
            read_emitter.publish_phase("reading-tags", p.processed, p.total);
        })),
        cancel: Some(cancel),
        on_walk_progress: Some(Arc::new(move |found| {
            walk_emitter.publish_phase("walking", found, 0);
        })),
    };

    info!("Scanning {} specific paths", paths.len());
    let path_bufs: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    let result = state
        .scanner
        .scan_paths_detailed(&path_bufs, &state.db, &options)
        .await;
    emitter.finish();
    let (summary, touched_ids) = result?;

    // A scanned directory becomes a library folder; single files are ignored.
    if !summary.cancelled {
        for path in &paths {
            super::library_refresh::remember_scan_root(&state.db, path).await;
        }
        state.jobs.watched_folders_changed.notify_one();
    }
    if summary.new_or_updated_tracks > 0 || summary.removed_stale > 0 {
        if summary.removed_stale > 0 {
            let _ = state.db.reconcile_albums().await;
            let _ = state.db.reconcile_artists().await;
        } else {
            reconcile_library_incremental_unlocked(&state, &touched_ids).await;
        }
        state.jobs.cover_sync.notify.notify_one();
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, summary.new_or_updated_tracks);
    }
    Ok(ScanSummaryDto {
        total_files_found: summary.total_files_found,
        new_or_updated_tracks: summary.new_or_updated_tracks,
        skipped_unchanged: summary.skipped_unchanged,
        errors: summary.errors,
        cancelled: summary.cancelled,
    })
}

#[tauri::command]
pub async fn get_library_summary(
    state: State<'_, AppState>,
) -> Result<LibrarySummary, CommandError> {
    state.db.library_summary().await.map_err(CommandError::from)
}

#[tauri::command]
pub async fn query_library_tracks(
    query: LibraryTrackQuery,
    state: State<'_, AppState>,
) -> Result<LibraryTrackPage, CommandError> {
    state
        .db
        .query_library_tracks(&query)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn get_library_albums_with_stats(
    state: State<'_, AppState>,
) -> Result<Vec<AlbumWithStatsRecord>, CommandError> {
    let mut albums = state.db.list_albums_with_stats().await?;
    for entry in &mut albums {
        entry.album.cover_path = entry
            .album
            .cover_path
            .as_deref()
            .and_then(|cp| crate::media_protocol::album_cover_url_opt(entry.album.id, cp));
    }
    Ok(albums)
}

#[tauri::command]
pub async fn get_album_tracks(
    album_id: i64,
    state: State<'_, AppState>,
) -> Result<Vec<TrackRecord>, CommandError> {
    state
        .db
        .list_tracks_by_album(album_id)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn get_library_track(
    track_id: Option<i64>,
    path: Option<String>,
    state: State<'_, AppState>,
) -> Result<Option<TrackRecord>, CommandError> {
    state
        .db
        .get_library_track(track_id, path.as_deref())
        .await
        .map_err(CommandError::from)
}

/// Shuffles matching library tracks directly in SQLite and starts playback without transferring
/// 50k tracks through the frontend WebView.
#[tauri::command]
pub async fn shuffle_library_query(
    query: LibraryTrackQuery,
    state: State<'_, AppState>,
) -> Result<Option<QueueItem>, CommandError> {
    let ids = state
        .db
        .query_library_track_ids(&query, Some(MAX_SHUFFLE_QUEUE_ITEMS), true)
        .await?;
    if ids.is_empty() {
        return Ok(None);
    }
    let with_albums = state.db.get_tracks_with_album_by_ids(&ids).await?;
    let mut items = Vec::with_capacity(ids.len());
    for id in ids {
        if let Some((track, album_title)) = with_albums.get(&id) {
            items.push(track.to_queue_item(album_title.clone()));
        }
    }
    if items.is_empty() {
        return Ok(None);
    }
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<Option<QueueItem>, CommandError> {
        let active = state.engine.set_queue_with_position(items, Some(0), None)?;
        super::queue::after_track_switch(&state, active.as_ref());
        super::queue::persist_queue_state(&state);
        if active.is_some() {
            super::playback::play_internal(&state)?;
        }
        Ok(active)
    })
    .await?
}

#[tauri::command]
pub async fn get_library_tracks(
    state: State<'_, AppState>,
) -> Result<Vec<TrackRecord>, CommandError> {
    state.db.list_tracks().await.map_err(CommandError::from)
}

/// A library track found by its path, with its album's title.
#[derive(Debug, Clone, serde::Serialize)]
pub struct FoundTrackDto {
    pub track: TrackRecord,
    pub album: Option<String>,
}

/// Looks up library tracks by path or `file://` URI. The answer has one entry per path, in order;
/// `null` means the library does not hold it.
#[tauri::command]
pub async fn find_library_tracks(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<Option<FoundTrackDto>>, CommandError> {
    let ids = state.db.find_track_ids_by_paths_or_uris(&paths).await?;
    let track_ids: Vec<i64> = ids.values().copied().collect();
    let tracks = state.db.get_tracks_with_album_by_ids(&track_ids).await?;
    Ok(paths
        .iter()
        .map(|path| {
            let (track, album) = tracks.get(ids.get(path)?)?.clone();
            Some(FoundTrackDto { track, album })
        })
        .collect())
}

/// Runs the one-shot startup tag refresh for tracks scanned before `CURRENT_TAG_VERSION` (e.g. genres).
pub async fn run_startup_tag_refresh(state: &AppState, app_handle: &AppHandle) {
    let _guard = state.jobs.tag_refresh.lock.lock().await;
    if state.jobs.tag_refresh.initial_done.load(Ordering::Acquire) {
        return;
    }
    match state.scanner.refresh_outdated_tags(&state.db).await {
        Ok(updated) => {
            state
                .jobs
                .tag_refresh
                .initial_done
                .store(true, Ordering::Release);
            if updated > 0 {
                let _ = app_handle.emit(LIBRARY_TAGS_REFRESHED_EVENT, updated);
            }
        }
        Err(err) => {
            state
                .jobs
                .tag_refresh
                .initial_done
                .store(true, Ordering::Release);
            warn!("Startup library tag refresh failed: {err}");
        }
    }
}

/// Ensures any pre-update tracks have their tags (genres) refreshed before querying Recap & Stats.
pub async fn ensure_library_tags_refreshed(state: &AppState) {
    if state.jobs.tag_refresh.initial_done.load(Ordering::Acquire) {
        return;
    }
    let _guard = state.jobs.tag_refresh.lock.lock().await;
    if state.jobs.tag_refresh.initial_done.load(Ordering::Acquire) {
        return;
    }
    if let Err(err) = state.scanner.refresh_outdated_tags(&state.db).await {
        warn!("On-demand library tag refresh failed: {err}");
    }
    state
        .jobs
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

/// Deletes every recorded play. Lifetime per-track counters stay.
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
