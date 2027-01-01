//! Commands for managing the music library, indexing, statistics and track metadata.

use super::error::CommandError;
use super::library_refresh::{
    ProgressEmitter, finish_scan_locked, prepare_backup, prune_old_backups, remember_scan_roots,
    scan_roots_with,
};
use crate::AppState;
use domain::queue::QueueItem;
use library::{LibraryScan, ScanOptions};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;

use storage::{
    AlbumWithStatsRecord, Database, DuplicateGroup, LibrarySummary, LibraryTrackPage,
    LibraryTrackQuery, TrackRecord,
};
use tauri::{AppHandle, Emitter, State};
use tracing::{info, warn};

const MAX_SHUFFLE_QUEUE_ITEMS: u32 = 2000;

/// Emitted whenever background backfill, a library scan, or tag edits update track genres/tags.
pub const LIBRARY_TAGS_REFRESHED_EVENT: &str = "auralune://library-tags-refreshed";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanSummaryDto {
    /// Audio files in the scanned paths.
    pub total_files_found: usize,
    /// Songs added or read again. A moved song is not among them.
    pub new_or_updated_tracks: usize,
    pub skipped_unchanged: usize,
    /// Songs whose file was renamed or moved: they keep their plays, rating and playlists.
    pub relinked: usize,
    /// Songs removed because their file is gone.
    pub removed: usize,
    pub errors: usize,
    #[serde(default)]
    pub cancelled: bool,
}

impl From<&LibraryScan> for ScanSummaryDto {
    fn from(result: &LibraryScan) -> Self {
        Self {
            total_files_found: result.scan.total_files_found,
            new_or_updated_tracks: result.new_or_updated(),
            skipped_unchanged: result.scan.skipped_unchanged,
            relinked: result.relinked(),
            removed: result.refresh.missing_removed,
            errors: result.scan.errors,
            cancelled: result.cancelled(),
        }
    }
}

/// Scans `paths` as the library job: progress events, the cancel button and, when it is done,
/// everything that follows from new, moved and removed files. The folders in `paths` join the
/// library.
async fn run_scan_job(
    app: AppHandle,
    state: &AppState,
    paths: Vec<PathBuf>,
) -> Result<ScanSummaryDto, CommandError> {
    let job = state.jobs.library.clone();
    let _guard = job.lock.lock().await;
    let cancel = job.reset_cancel();
    let emitter = Arc::new(ProgressEmitter::new(app.clone(), job.clone()));
    emitter.publish_phase("walking", 0, 0);

    let walk_emitter = Arc::clone(&emitter);
    let read_emitter = Arc::clone(&emitter);
    let options = ScanOptions {
        progress: Some(Arc::new(move |p| {
            read_emitter.publish_phase("reading-tags", p.processed, p.total);
        })),
        cancel: Some(cancel),
        on_walk_progress: Some(Arc::new(move |found| {
            walk_emitter.publish_phase("walking", found, 0);
        })),
        ..ScanOptions::default()
    };

    let check_emitter = Arc::clone(&emitter);
    let result = scan_with_backup(&app, state, &paths, options, check_emitter).await;
    emitter.finish();
    let result = result?;

    // The files are in the library even if only the check after the scan was stopped.
    if !result.scan.cancelled {
        remember_scan_roots(&state.db, paths).await;
        state.jobs.watched_folders_changed.notify_one();
    }
    let changed = result.change_count();
    if changed > 0 {
        finish_scan_locked(state, changed).await;
        state.jobs.cover_sync.notify.notify_one();
        // The UI reloads on any count above zero, moves and removals included.
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, changed);
    }
    Ok(ScanSummaryDto::from(&result))
}

async fn scan_with_backup(
    app: &AppHandle,
    state: &AppState,
    paths: &[PathBuf],
    options: ScanOptions,
    emitter: Arc<ProgressEmitter>,
) -> Result<LibraryScan, CommandError> {
    let roots = scan_roots_with(&state.db, paths.to_vec()).await;
    let backup = prepare_backup(app).await?;
    let result = library::scan_into_library(
        &state.scanner,
        &state.db,
        &roots,
        paths,
        options,
        Some(backup.clone()),
        move |p| emitter.publish(p),
    )
    .await;
    prune_old_backups(&backup).await?;
    Ok(result?)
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

    info!("Library scan started for: {folder_path}");
    run_scan_job(app, state.inner(), vec![PathBuf::from(folder_path)]).await
}

#[tauri::command]
pub async fn scan_paths(
    paths: Vec<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ScanSummaryDto, CommandError> {
    if paths.is_empty() {
        return Ok(ScanSummaryDto::from(&LibraryScan::default()));
    }

    info!("Scanning {} specific paths", paths.len());
    let paths = paths.into_iter().map(PathBuf::from).collect();
    run_scan_job(app, state.inner(), paths).await
}

#[tauri::command]
pub async fn get_library_summary(
    state: State<'_, AppState>,
) -> Result<LibrarySummary, CommandError> {
    Ok(state.db.library_summary().await?)
}

#[tauri::command]
pub async fn query_library_tracks(
    query: LibraryTrackQuery,
    state: State<'_, AppState>,
) -> Result<LibraryTrackPage, CommandError> {
    Ok(state.db.query_library_tracks(&query).await?)
}

#[tauri::command]
pub async fn get_library_albums_with_stats(
    state: State<'_, AppState>,
) -> Result<Vec<AlbumWithStatsRecord>, CommandError> {
    let mut albums = state.db.list_albums_with_stats().await?;
    for entry in &mut albums {
        let album = &mut entry.album;
        // That cover belongs to one song, not to all the songs without an album.
        let cover = album.cover_path.take().filter(|_| !entry.is_placeholder);
        album.cover_path = state.cover_versions.url_opt(album.id, cover.as_deref());
    }
    Ok(albums)
}

#[tauri::command]
pub async fn get_album_tracks(
    album_id: i64,
    state: State<'_, AppState>,
) -> Result<Vec<TrackRecord>, CommandError> {
    Ok(state.db.list_tracks_by_album(album_id).await?)
}

#[tauri::command]
pub async fn get_library_track(
    track_id: Option<i64>,
    path: Option<String>,
    state: State<'_, AppState>,
) -> Result<Option<TrackRecord>, CommandError> {
    library_track(&state.db, track_id, path.as_deref()).await
}

/// One library track, by its id or else by its path, which may lead through a linked folder.
pub async fn library_track(
    db: &Database,
    track_id: Option<i64>,
    path: Option<&str>,
) -> Result<Option<TrackRecord>, CommandError> {
    if let Some(track) = db.get_library_track(track_id, path).await? {
        return Ok(Some(track));
    }
    let Some(path) = path.map(str::trim).filter(|path| !path.is_empty()) else {
        return Ok(None);
    };
    let found = library_tracks_at(db, &[path.to_string()]).await?;
    Ok(found.into_iter().flatten().next().map(|found| found.track))
}

/// A library track that has to exist.
pub async fn require_track(db: &Database, track_id: i64) -> Result<TrackRecord, CommandError> {
    db.get_track_by_id(track_id)
        .await?
        .ok_or_else(|| CommandError::not_found(format!("Track with ID {track_id} not found")))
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
        .sample_library_track_ids(&query, MAX_SHUFFLE_QUEUE_ITEMS)
        .await?;
    let mut tracks = state.db.get_tracks_with_album_by_ids(&ids).await?;
    let items: Vec<QueueItem> = ids
        .iter()
        .filter_map(|id| tracks.remove(id))
        .map(|(track, album)| track.to_queue_item(album))
        .collect();
    if items.is_empty() {
        return Ok(None);
    }
    state
        .try_blocking(move |state| -> Result<Option<QueueItem>, CommandError> {
            let active = state.engine.set_queue_with_position(items, Some(0), None)?;
            super::queue::after_track_switch(state, active.as_ref(), true);
            if active.is_some() {
                super::playback::play_internal(state)?;
            }
            Ok(active)
        })
        .await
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
    library_tracks_at(&state.db, &paths).await
}

/// The library tracks of files, one entry per path, in order. A path that leads through a linked
/// folder is found as well: the library stores where a file really is.
pub async fn library_tracks_at(
    db: &Database,
    paths: &[String],
) -> Result<Vec<Option<FoundTrackDto>>, CommandError> {
    let mut ids = db.find_track_ids_by_paths_or_uris(paths).await?;
    let missed: Vec<String> = paths
        .iter()
        .filter(|path| !ids.contains_key(*path))
        .cloned()
        .collect();
    if !missed.is_empty() {
        let resolved = tokio::task::spawn_blocking(move || real_paths(missed)).await?;
        let real: Vec<String> = resolved.iter().map(|(_, real)| real.clone()).collect();
        let real_ids = db.find_track_ids_by_paths_or_uris(&real).await?;
        for (path, real) in resolved {
            if let Some(&id) = real_ids.get(&real) {
                ids.insert(path, id);
            }
        }
    }
    let track_ids: Vec<i64> = ids.values().copied().collect();
    let tracks = db.get_tracks_with_album_by_ids(&track_ids).await?;
    Ok(paths
        .iter()
        .map(|path| {
            let (track, album) = tracks.get(ids.get(path)?)?.clone();
            Some(FoundTrackDto { track, album })
        })
        .collect())
}

/// Each path with the place it really leads to. Those that lead nowhere are left out.
fn real_paths(paths: Vec<String>) -> Vec<(String, String)> {
    paths
        .into_iter()
        .filter_map(|path| {
            let real = super::paths::real_path(&audio_engine::uri::local_path(&path)).ok()?;
            Some((path, real.to_string_lossy().into_owned()))
        })
        .collect()
}

/// The queue items of files that were just dropped, picked or opened, one per path, in order.
#[tauri::command]
pub async fn describe_files(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<QueueItem>, CommandError> {
    Ok(describe_paths(&state.db, &paths).await)
}

/// What each file becomes in the queue: its library song, or else what its tags say.
pub async fn describe_paths(db: &Database, paths: &[String]) -> Vec<QueueItem> {
    let mut found = library_tracks_at(db, paths).await.unwrap_or_else(|e| {
        warn!("Failed to look up opened files in the library: {e}");
        Vec::new()
    });
    found.resize_with(paths.len(), || None);
    let mut items = Vec::with_capacity(paths.len());
    for (path, found) in paths.iter().zip(found) {
        items.push(match found {
            Some(FoundTrackDto { track, album }) => super::queue::library_queue_item(&track, album),
            None => super::playback::queue_item_from_tags(path).await,
        });
    }
    items
}

/// [`ensure_library_tags_refreshed`] in the background of the start.
pub async fn run_startup_tag_refresh(state: &AppState, app_handle: &AppHandle) {
    let updated = ensure_library_tags_refreshed(state).await;
    if updated > 0 {
        let _ = app_handle.emit(LIBRARY_TAGS_REFRESHED_EVENT, updated);
    }
}

/// Reads tracks scanned before `CURRENT_TAG_VERSION` again (e.g. for their genres), once per start
/// of the app. Returns how many there were.
pub async fn ensure_library_tags_refreshed(state: &AppState) -> usize {
    let refresh = || async {
        let refreshed = state.scanner.refresh_outdated_tags(&state.db).await;
        refreshed.unwrap_or_else(|e| {
            warn!("Library tag refresh failed: {e}");
            0
        })
    };
    *state.jobs.tag_refresh.get_or_init(refresh).await
}

#[tauri::command]
pub async fn toggle_favorite(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    Ok(state.db.toggle_favorite(track_id).await?)
}

#[tauri::command]
pub async fn set_track_rating(
    track_id: i64,
    rating: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    Ok(state.db.set_track_rating(track_id, rating).await?)
}

#[tauri::command]
pub async fn reset_track_plays(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    Ok(state.db.reset_track_plays(track_id).await?)
}

#[tauri::command]
pub async fn find_duplicate_tracks(
    state: State<'_, AppState>,
) -> Result<Vec<DuplicateGroup>, CommandError> {
    Ok(state.db.find_duplicate_tracks().await?)
}

/// Removes a track from the library database. The file on disk is never touched (ADR 0002).
#[tauri::command]
pub async fn delete_track_record(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    Ok(state.db.delete_track(track_id).await?)
}
