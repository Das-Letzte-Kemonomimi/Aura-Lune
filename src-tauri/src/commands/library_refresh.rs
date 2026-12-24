//! "Refresh library": the one-job-at-a-time lock, progress events, the pre-refresh backup,
//! remembered library folders and the artists credited on a track.

use super::error::CommandError;
use super::library::LIBRARY_TAGS_REFRESHED_EVENT;
use crate::AppState;
use audio_engine::sync::LockExt;
use library::{RefreshMode, RefreshProgress, RefreshSummary};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use storage::{Database, GROUPING_RULES_VERSION, TrackArtist};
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
/// The copy from before new grouping rules were applied.
const REGROUP_BACKUP_PREFIX: &str = "library-pre-regroup-";
/// The [`GROUPING_RULES_VERSION`] the library was last grouped with.
const SETTING_GROUPING_RULES: &str = "library.groupingRulesVersion";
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
        self.progress.lock_safe().clone()
    }

    pub(super) fn store(&self, dto: &LibraryRefreshProgressDto) {
        *self.progress.lock_safe() = dto.clone();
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
            let mut last = self.last.lock_safe();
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
    if !existing.is_empty() {
        let summary = state
            .scanner
            .scan_paths_with_options(&existing, &state.db, &library::ScanOptions::default())
            .await?;
        changed += summary.new_or_updated_tracks;
    }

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
            changed += removed;
        }
    }

    if changed > 0 {
        regroup_library_locked(state).await;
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

/// The artists credited on a track, in the order its tag names them.
#[tauri::command]
pub async fn get_track_artists(
    state: State<'_, AppState>,
    track_id: i64,
) -> Result<Vec<TrackArtist>, CommandError> {
    let mut credits = state.db.list_track_artists(&[track_id]).await?;
    Ok(credits.remove(&track_id).unwrap_or_default())
}

/// Regroups albums and artists. The caller holds `jobs.library.lock`.
pub(super) async fn regroup_library_locked(state: &AppState) {
    let started = Instant::now();
    match state.db.reconcile_library().await {
        Ok(summary) => debug!(
            "Library regrouping took {:?}: {summary:?}",
            started.elapsed()
        ),
        Err(err) => warn!("Library regrouping failed: {err}"),
    }
}

/// Regroups the library after a scan that wrote or removed `changed` tracks, and tidies the
/// database when they were many. The caller holds `jobs.library.lock`.
pub(super) async fn finish_scan_locked(state: &AppState, changed: usize) {
    regroup_library_locked(state).await;
    if let Err(err) = library::tidy_after_scan(&state.db, changed).await {
        warn!("Tidying the database after a scan failed: {err}");
    }
}

/// Regroups albums and artists after a tag edit. Skipped while a library job runs (it regroups at
/// its end anyway).
pub async fn regroup_library(state: &AppState) {
    let Ok(_guard) = state.jobs.library.lock.try_lock() else {
        debug!("Library regrouping skipped: a library job is running");
        return;
    };
    regroup_library_locked(state).await;
}

/// Regroups a library that an older version grouped, once per [`GROUPING_RULES_VERSION`]. A copy
/// of the database is kept first; without one the library is left alone until the next start.
pub(crate) async fn run_startup_regrouping(app: &AppHandle, state: &AppState) {
    let _guard = state.jobs.library.lock.lock().await;
    match regroup_after_update(app, state).await {
        Ok(true) => {
            let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, 1usize);
        }
        Ok(false) => {}
        Err(err) => warn!("Regrouping the library after an update failed: {err}"),
    }
}

/// Whether anything changed.
async fn regroup_after_update(app: &AppHandle, state: &AppState) -> Result<bool, CommandError> {
    let stored = state.db.get_app_setting(SETTING_GROUPING_RULES).await?;
    let version = stored.and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
    if version >= GROUPING_RULES_VERSION {
        return Ok(false);
    }
    let mut changed = false;
    if state.db.count_tracks().await? > 0 {
        let backup = new_backup_path(app, REGROUP_BACKUP_PREFIX).await?;
        state.db.library_backup_into(&backup).await?;
        prune_backups_in_parent(&backup, REGROUP_BACKUP_PREFIX).await?;
        let summary = state.db.reconcile_library().await?;
        info!("Regrouped the library with new rules: {summary:?}");
        changed = summary.changed;
    }
    state
        .db
        .set_app_setting(SETTING_GROUPING_RULES, &GROUPING_RULES_VERSION.to_string())
        .await?;
    Ok(changed)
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

/// Adds scanned folders to [`SETTING_LIBRARY_SCAN_ROOTS`]; folders inside them are dropped.
/// Anything that is not a usable library folder (a file, `/`) is ignored.
pub async fn remember_scan_roots(db: &Database, folders: Vec<PathBuf>) {
    let usable = tokio::task::spawn_blocking(move || {
        folders
            .iter()
            .filter_map(|path| validate_library_folder(path).ok())
            .collect::<Vec<_>>()
    })
    .await
    .unwrap_or_default();
    if usable.is_empty() {
        return;
    }
    let roots = usable
        .into_iter()
        .fold(load_scan_roots(db).await, merge_scan_roots);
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
