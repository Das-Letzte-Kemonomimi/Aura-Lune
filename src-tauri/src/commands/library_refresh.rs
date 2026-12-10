//! "Refresh library": the one-job-at-a-time lock, progress events, the pre-refresh backup,
//! remembered library folders and the canonical artist index.

use super::error::CommandError;
use super::library::LIBRARY_TAGS_REFRESHED_EVENT;
use crate::AppState;
use library::{RefreshMode, RefreshProgress, RefreshSummary};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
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

/// Serialises library-wide jobs (refresh, post-scan regrouping) and caches refresh progress.
#[derive(Default)]
pub struct LibraryJobState {
    pub lock: tokio::sync::Mutex<()>,
    pub progress: std::sync::Mutex<LibraryRefreshProgressDto>,
}

impl LibraryJobState {
    fn current(&self) -> LibraryRefreshProgressDto {
        self.progress
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn store(&self, dto: &LibraryRefreshProgressDto) {
        *self.progress.lock().unwrap_or_else(|e| e.into_inner()) = dto.clone();
    }
}

/// Throttles refresh progress to the frontend; safe to call from blocking threads.
struct ProgressEmitter {
    app: AppHandle,
    job: Arc<LibraryJobState>,
    last: std::sync::Mutex<Option<(Instant, &'static str)>>,
}

impl ProgressEmitter {
    fn publish(&self, progress: RefreshProgress) {
        let phase = progress.phase.as_str();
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
            processed: progress.processed as u64,
            total: progress.total as u64,
        };
        self.job.store(&dto);
        let _ = self.app.emit(LIBRARY_REFRESH_PROGRESS_EVENT, dto);
    }
}

#[tauri::command]
pub async fn refresh_library(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<RefreshSummary, CommandError> {
    let job = state.library_job.clone();
    if job.current().running {
        return Err(CommandError::validation(
            "A library refresh is already running",
        ));
    }
    // A silent job (folder watching, regrouping after an import) ends soon: wait for it.
    let _guard = job.lock.lock().await;
    run_refresh(RefreshMode::Full, &app, &state).await
}

/// Runs one refresh and reports its progress. The caller holds the library job lock.
pub(super) async fn run_refresh(
    mode: RefreshMode,
    app: &AppHandle,
    state: &AppState,
) -> Result<RefreshSummary, CommandError> {
    let job = state.library_job.clone();
    let roots = load_scan_roots(&state.db).await;
    let backup = prepare_backup(app).await?;

    info!(
        "Library refresh ({mode:?}) started ({} stored roots)",
        roots.len()
    );
    let emitter = ProgressEmitter {
        app: app.clone(),
        job: job.clone(),
        last: std::sync::Mutex::new(None),
    };
    let result = library::refresh_library(
        &state.scanner,
        &state.db,
        &roots,
        mode,
        Some(backup.clone()),
        move |p| emitter.publish(p),
    )
    .await;

    let finished = LibraryRefreshProgressDto {
        running: false,
        ..job.current()
    };
    job.store(&finished);
    let _ = app.emit(LIBRARY_REFRESH_PROGRESS_EVENT, finished);

    prune_old_backups(&backup).await?;
    let summary = result.map_err(|e| CommandError::from(e).context("Library refresh failed"))?;
    if mode == RefreshMode::Full || summary.has_changes() {
        state.cover_sync.notify.notify_one();
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, summary.tags_reread);
    }
    Ok(summary)
}

/// The check behind folder watching: a quick refresh without progress reports, so the UI hears
/// of it only when something changed. Waits for a running library job.
pub(crate) async fn check_watched_folders(
    app: &AppHandle,
    state: &AppState,
) -> Result<(), CommandError> {
    let _guard = state.library_job.lock.lock().await;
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
        state.cover_sync.notify.notify_one();
        // The UI reloads on any count above zero, removals included.
        let changed = summary.tags_reread + summary.relinked + summary.missing_removed;
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, changed);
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
    Ok(state.library_job.current())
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
    let _guard = state.library_job.lock.lock().await;
    state.db.reconcile_artists().await?;
    Ok(state.db.artist_index().await?)
}

/// Regroups albums and artists after a scan or tag edit. Skipped while a refresh runs (the
/// refresh regroups at its end anyway).
pub async fn reconcile_library(state: &AppState) {
    let Ok(_guard) = state.library_job.lock.try_lock() else {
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
        .map(PathBuf::from)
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
    let canonical = path.canonicalize()?;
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
