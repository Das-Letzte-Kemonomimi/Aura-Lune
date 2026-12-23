//! "Refresh library": the one-job-at-a-time lock, progress events, the pre-refresh backup,
//! remembered library folders and the canonical artist index.

use super::error::CommandError;
use super::library::LIBRARY_TAGS_REFRESHED_EVENT;
use crate::AppState;
use library::{RefreshMode, RefreshProgress, RefreshSummary};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use storage::{ArtistIndexEntry, Database};
use tauri::{AppHandle, Emitter, Manager, State};
use tracing::{debug, info, warn};

/// Progress of a running refresh (`running: false` once it ends).
pub const LIBRARY_REFRESH_PROGRESS_EVENT: &str = "auralune://library-refresh-progress";

/// JSON array of the library folders the user scanned (canonical, no nested duplicates).
pub const SETTING_LIBRARY_SCAN_ROOTS: &str = "library.scanRoots";

/// Pre-refresh database copies kept in `<app data>/backups/`.
const BACKUPS_KEPT: usize = 3;
const BACKUP_PREFIX: &str = "library-pre-refresh-";
/// Copies taken by folder watching rotate on their own, so deleting a few files cannot push
/// out the copy from before a full scan.
const WATCH_BACKUP_PREFIX: &str = "library-pre-watch-";
/// Progress events are capped at 10 Hz; a phase change is always sent.
const PROGRESS_MIN_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryRefreshProgressDto {
    pub running: bool,
    pub phase: String,
    pub processed: u64,
    pub total: u64,
}

/// Serialises library-wide jobs (refresh, scan, post-scan regrouping) and caches refresh progress.
#[derive(Default)]
pub struct LibraryJobState {
    pub lock: tokio::sync::Mutex<()>,
    pub progress: std::sync::Mutex<LibraryRefreshProgressDto>,
    pub cancel: Arc<AtomicBool>,
}

impl LibraryJobState {
    pub(super) fn current(&self) -> LibraryRefreshProgressDto {
        self.progress
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub(super) fn store(&self, dto: &LibraryRefreshProgressDto) {
        *self.progress.lock().unwrap_or_else(|e| e.into_inner()) = dto.clone();
    }

    pub(super) fn reset_cancel(&self) -> Arc<AtomicBool> {
        self.cancel.store(false, Ordering::Release);
        Arc::clone(&self.cancel)
    }

    pub(super) fn request_cancel(&self) -> bool {
        let running = self.current().running;
        if running {
            self.cancel.store(true, Ordering::Release);
        }
        running
    }
}

/// Throttles refresh/scan progress to the frontend; safe to call from blocking/worker threads.
pub(super) struct ProgressEmitter {
    pub(super) app: AppHandle,
    pub(super) job: Arc<LibraryJobState>,
    pub(super) last: std::sync::Mutex<Option<(Instant, &'static str)>>,
}

impl ProgressEmitter {
    pub(super) fn new(app: AppHandle, job: Arc<LibraryJobState>) -> Self {
        Self {
            app,
            job,
            last: std::sync::Mutex::new(None),
        }
    }

    pub(super) fn publish_phase(&self, phase: &'static str, processed: usize, total: usize) {
        {
            let mut last = self.last.lock().unwrap_or_else(|e| e.into_inner());
            let due = last.is_none_or(|(at, last_phase)| {
                last_phase != phase || at.elapsed() >= PROGRESS_MIN_INTERVAL
            });
            if !due {
                return;
            }
            *last = Some((Instant::now(), phase));
        }
        let dto = LibraryRefreshProgressDto {
            running: true,
            phase: phase.to_string(),
            processed: processed as u64,
            total: total as u64,
        };
        self.job.store(&dto);
        let _ = self.app.emit(LIBRARY_REFRESH_PROGRESS_EVENT, dto);
    }

    pub(super) fn publish(&self, progress: RefreshProgress) {
        self.publish_phase(progress.phase.as_str(), progress.processed, progress.total);
    }

    pub(super) fn finish(&self) {
        let finished = LibraryRefreshProgressDto {
            running: false,
            ..self.job.current()
        };
        self.job.store(&finished);
        let _ = self.app.emit(LIBRARY_REFRESH_PROGRESS_EVENT, finished);
    }
}

#[tauri::command]
pub async fn refresh_library(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<RefreshSummary, CommandError> {
    let job = state.jobs.library.clone();
    if job.current().running {
        return Err(CommandError::validation(
            "A library refresh is already running",
        ));
    }
    // A silent job (folder watching, regrouping after an import) ends soon: wait for it.
    let _guard = job.lock.lock().await;
    run_refresh(RefreshMode::Full, &app, &state).await
}

/// Cancels the currently running library scan or refresh, if any.
#[tauri::command]
pub async fn cancel_library_job(state: State<'_, AppState>) -> Result<bool, CommandError> {
    Ok(state.jobs.library.request_cancel())
}

/// Runs one refresh and reports its progress. The caller holds the library job lock.
pub(super) async fn run_refresh(
    mode: RefreshMode,
    app: &AppHandle,
    state: &AppState,
) -> Result<RefreshSummary, CommandError> {
    let job = state.jobs.library.clone();
    let cancel = job.reset_cancel();
    let roots = load_scan_roots(&state.db).await;
    let backup = prepare_backup(app).await?;

    info!(
        "Library refresh ({mode:?}) started ({} stored roots)",
        roots.len()
    );
    let emitter = ProgressEmitter::new(app.clone(), job.clone());
    emitter.publish_phase("preparing", 0, 0);
    let result = library::refresh_library_with_cancel(
        &state.scanner,
        &state.db,
        &roots,
        mode,
        Some(backup.clone()),
        Some(cancel),
        move |p| emitter.publish(p),
    )
    .await;

    ProgressEmitter::new(app.clone(), job.clone()).finish();

    prune_old_backups(&backup).await?;
    let summary = result.map_err(|e| CommandError::from(e).context("Library refresh failed"))?;
    if !summary.cancelled && (mode == RefreshMode::Full || summary.has_changes()) {
        state.jobs.cover_sync.notify.notify_one();
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, summary.change_count());
    }
    Ok(summary)
}

/// Surgical handler behind folder watching: scans only the reported audio files that exist on
/// disk and removes vanished ones, avoiding a full 50k-track directory walk.
pub(crate) async fn run_watched_paths(
    paths: Vec<PathBuf>,
    app: &AppHandle,
    state: &AppState,
) -> Result<(), CommandError> {
    if paths.is_empty() {
        return Ok(());
    }
    let _guard = state.jobs.library.lock.lock().await;
    let mut existing: Vec<PathBuf> = Vec::new();
    let mut vanished: Vec<String> = Vec::new();
    let checked = tokio::task::spawn_blocking(move || {
        let mut ex = Vec::new();
        let mut va = Vec::new();
        for p in paths {
            match p.try_exists() {
                Ok(true) if p.is_file() => ex.push(p),
                Ok(false) => {
                    va.push(p.display().to_string());
                }
                _ => {}
            }
        }
        (ex, va)
    })
    .await?;
    existing.extend(checked.0);
    vanished.extend(checked.1);

    let mut changed = 0usize;
    let mut touched_ids: Vec<i64> = Vec::new();
    if !existing.is_empty() {
        let (summary, touched) = state
            .scanner
            .scan_paths_detailed(&existing, &state.db, &library::ScanOptions::default())
            .await?;
        changed += summary.new_or_updated_tracks;
        touched_ids.extend(touched);
    }

    let mut removed_any = false;
    if !vanished.is_empty() {
        let ids_by_path = state.db.find_track_ids_by_paths_or_uris(&vanished).await?;
        if !ids_by_path.is_empty() {
            let ids: Vec<i64> = ids_by_path.values().copied().collect();
            let with_albums = state.db.get_tracks_with_album_by_ids(&ids).await?;
            let to_delete: Vec<(i64, Option<i64>)> = with_albums
                .values()
                .map(|(t, _)| (t.id, t.album_id))
                .collect();
            let removed = state.db.delete_tracks_by_ids(&to_delete).await?;
            if removed > 0 {
                changed += removed;
                removed_any = true;
            }
        }
    }

    if changed > 0 {
        let _ = state.db.reconcile_albums().await;
        if removed_any {
            let _ = state.db.reconcile_artists().await;
        } else if !touched_ids.is_empty() {
            let _ = state.db.reconcile_artists_for_tracks(&touched_ids).await;
        }
        state.jobs.cover_sync.notify.notify_one();
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, changed);
    }
    Ok(())
}

/// The check behind folder watching: a quick refresh without progress reports, so the UI hears
/// of it only when something changed. Waits for a running library job.
pub(crate) async fn check_watched_folders(
    app: &AppHandle,
    state: &AppState,
) -> Result<(), CommandError> {
    let _guard = state.jobs.library.lock.lock().await;
    let roots = load_scan_roots(&state.db).await;
    let backup = new_backup_path(app, WATCH_BACKUP_PREFIX).await?;
    let result = library::refresh_library(
        &state.scanner,
        &state.db,
        &roots,
        RefreshMode::Quick,
        Some(backup.clone()),
        |_| {},
    )
    .await;
    prune_backups_in_parent(&backup, WATCH_BACKUP_PREFIX).await?;
    let summary = result?;
    if summary.has_changes() {
        state.jobs.cover_sync.notify.notify_one();
        // The UI reloads on any count above zero, removals included.
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, summary.change_count());
    }
    Ok(())
}

/// A new file name in `<app data>/backups/` for a copy taken before a destructive step.
pub(super) async fn prepare_backup(app: &AppHandle) -> Result<PathBuf, CommandError> {
    new_backup_path(app, BACKUP_PREFIX).await
}

async fn new_backup_path(app: &AppHandle, prefix: &'static str) -> Result<PathBuf, CommandError> {
    let backups_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| CommandError::internal(format!("App data directory unavailable: {e}")))?
        .join("backups");
    tokio::task::spawn_blocking(move || next_backup_path(&backups_dir, prefix)).await?
}

pub(super) async fn prune_old_backups(backup: &Path) -> Result<(), CommandError> {
    prune_backups_in_parent(backup, BACKUP_PREFIX).await
}

async fn prune_backups_in_parent(backup: &Path, prefix: &'static str) -> Result<(), CommandError> {
    if let Some(dir) = backup.parent().map(Path::to_path_buf) {
        tokio::task::spawn_blocking(move || prune_backups(&dir, prefix, BACKUPS_KEPT)).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn get_library_refresh_progress(
    state: State<'_, AppState>,
) -> Result<LibraryRefreshProgressDto, CommandError> {
    Ok(state.jobs.library.current())
}

#[tauri::command]
pub async fn get_artist_index(
    state: State<'_, AppState>,
) -> Result<Vec<ArtistIndexEntry>, CommandError> {
    let index = state.db.artist_index().await?;
    if !index.is_empty() || state.db.count_tracks().await? == 0 {
        return Ok(index);
    }
    // A library from before artist credits existed: build them once.
    let _guard = state.jobs.library.lock.lock().await;
    state.db.reconcile_artists().await?;
    Ok(state.db.artist_index().await?)
}

/// Regroups albums and updates artist credits for `track_ids` (or full library when `None`).
/// Caller may already hold `library_job.lock`.
pub async fn reconcile_library_incremental_unlocked(state: &AppState, track_ids: &[i64]) {
    let started = Instant::now();
    if let Err(err) = state.db.reconcile_albums().await {
        warn!("Album regrouping failed: {err}");
    }
    if !track_ids.is_empty() {
        if let Err(err) = state.db.reconcile_artists_for_tracks(track_ids).await {
            warn!("Incremental artist regrouping failed: {err}");
        }
    }
    debug!(
        "Incremental library regrouping ({} tracks) took {:?}",
        track_ids.len(),
        started.elapsed()
    );
}

/// Regroups albums and artists after a scan or tag edit. Skipped while a refresh runs (the
/// refresh regroups at its end anyway).
pub async fn reconcile_library(state: &AppState) {
    let Ok(_guard) = state.jobs.library.lock.try_lock() else {
        debug!("Library regrouping skipped: a library job is running");
        return;
    };
    let started = Instant::now();
    if let Err(err) = state.db.reconcile_albums().await {
        warn!("Album regrouping failed: {err}");
    }
    if let Err(err) = state.db.reconcile_artists().await {
        warn!("Artist regrouping failed: {err}");
    }
    debug!("Library regrouping took {:?}", started.elapsed());
}

pub(crate) async fn load_scan_roots(db: &Database) -> Vec<PathBuf> {
    db.get_app_setting(SETTING_LIBRARY_SCAN_ROOTS)
        .await
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
        .unwrap_or_default()
        .into_iter()
        .map(|s| domain::paths::strip_verbatim_prefix(PathBuf::from(s)))
        .collect()
}

/// Adds a scanned folder to [`SETTING_LIBRARY_SCAN_ROOTS`]; folders inside it are dropped.
/// Anything that is not a usable library folder (a file, `/`) is ignored.
pub async fn remember_scan_root(db: &Database, folder: &str) {
    let path = PathBuf::from(folder);
    let Ok(Ok(canonical)) =
        tokio::task::spawn_blocking(move || validate_library_folder(&path)).await
    else {
        return;
    };
    let roots = merge_scan_roots(load_scan_roots(db).await, canonical);
    if let Err(err) = save_scan_roots(db, &roots).await {
        warn!("Could not remember the library folder: {err}");
    }
}

pub(super) async fn save_scan_roots(db: &Database, roots: &[PathBuf]) -> Result<(), CommandError> {
    let encoded: Vec<String> = roots.iter().map(|r| r.display().to_string()).collect();
    let json =
        serde_json::to_string(&encoded).map_err(|e| CommandError::internal(e.to_string()))?;
    db.set_app_setting(SETTING_LIBRARY_SCAN_ROOTS, &json)
        .await?;
    Ok(())
}

/// The canonical form of a folder that may join the library: an existing directory given by an
/// absolute, UTF-8 path, other than `/`. Blocking.
pub fn validate_library_folder(path: &Path) -> Result<PathBuf, CommandError> {
    if !path.is_absolute() {
        return Err(CommandError::validation(
            "A library folder needs an absolute path",
        ));
    }
    let canonical = domain::paths::strip_verbatim_prefix(path.canonicalize()?);
    if !canonical.is_dir() {
        return Err(CommandError::validation(
            "A library folder must be a directory",
        ));
    }
    if canonical.parent().is_none() || canonical.to_str().is_none() {
        return Err(CommandError::validation(
            "This folder cannot be added to the library",
        ));
    }
    Ok(canonical)
}

/// Adds `root` unless a stored folder already contains it, and drops stored folders inside it.
pub fn merge_scan_roots(mut roots: Vec<PathBuf>, root: PathBuf) -> Vec<PathBuf> {
    if roots.iter().any(|r| root.starts_with(r)) {
        return roots;
    }
    roots.retain(|r| !r.starts_with(&root));
    roots.push(root);
    roots.sort();
    roots
}

/// A fresh, not yet existing backup file name in `dir` (created if needed).
fn next_backup_path(dir: &Path, prefix: &str) -> Result<PathBuf, CommandError> {
    std::fs::create_dir_all(dir)?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut candidate = dir.join(format!("{prefix}{stamp}.db"));
    let mut n = 1;
    while candidate.exists() {
        candidate = dir.join(format!("{prefix}{stamp}-{n}.db"));
        n += 1;
    }
    Ok(candidate)
}

/// Keeps the `keep` newest backups named `prefix…` in `dir` and deletes the older ones.
pub fn prune_backups(dir: &Path, prefix: &str, keep: usize) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut backups: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with(prefix))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    backups.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    for (_, path) in backups.into_iter().skip(keep) {
        if let Err(err) = std::fs::remove_file(&path) {
            warn!("Could not delete old backup {}: {err}", path.display());
        }
    }
}
