//! "Refresh library": the one-job-at-a-time lock, progress events, the pre-refresh backup,
//! remembered library folders and the artists credited on a track.

mod backups;
mod roots;

use super::error::CommandError;
use super::library::LIBRARY_TAGS_REFRESHED_EVENT;
use crate::AppState;
use audio_engine::sync::LockExt;
pub use backups::prune_backups;
use backups::{
    REGROUP_BACKUP_PREFIX, WATCH_BACKUP_PREFIX, new_backup_path, prune_backups_in_parent,
};
pub(super) use backups::{next_backup_path, prepare_backup, prune_old_backups};
use library::{RefreshMode, RefreshProgress, RefreshSummary};
pub(crate) use roots::load_scan_roots;
pub use roots::{
    SETTING_LIBRARY_SCAN_ROOTS, merge_scan_roots, remember_scan_roots, validate_library_folder,
};
pub(super) use roots::{save_scan_roots, scan_roots_with};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime};
use storage::{Database, GROUPING_RULES_VERSION, TrackArtist};
use tauri::{AppHandle, Emitter, Manager, State};
use tracing::{debug, info, warn};

/// Progress of a running refresh (`running: false` once it ends).
pub const LIBRARY_REFRESH_PROGRESS_EVENT: &str = "auralune://library-refresh-progress";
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
    /// A job that shows its progress has begun, and has not ended: see [`Self::begin`].
    claimed: AtomicBool,
}

/// A library job that shows its progress, from [`LibraryJobState::begin`] until it is dropped.
pub struct LibraryJobGuard<'a> {
    _lock: tokio::sync::MutexGuard<'a, ()>,
    _claim: JobClaim<'a>,
}

/// Gives the place of the running job back, however the job ends.
struct JobClaim<'a>(&'a LibraryJobState);

impl Drop for JobClaim<'_> {
    fn drop(&mut self) {
        let job = self.0;
        // A job that was dropped halfway must not look as if it ran for ever.
        let progress = job.current();
        if progress.running {
            job.store(&LibraryRefreshProgressDto {
                running: false,
                ..progress
            });
        }
        job.claimed.store(false, Ordering::Release);
    }
}

impl LibraryJobState {
    pub(super) fn current(&self) -> LibraryRefreshProgressDto {
        self.progress.lock_safe().clone()
    }

    pub(super) fn store(&self, dto: &LibraryRefreshProgressDto) {
        *self.progress.lock_safe() = dto.clone();
    }

    /// Starts a job once a silent one (folder watching, regrouping after an import) has ended.
    /// Refuses while one runs that shows its progress, because that can take long.
    ///
    /// The place is taken before the wait, so of two requests at the same moment the second one
    /// is refused, and not started once the first is done.
    pub(super) async fn begin(&self) -> Result<LibraryJobGuard<'_>, CommandError> {
        if self.current().running || self.claimed.swap(true, Ordering::AcqRel) {
            return Err(CommandError::validation(
                "A library refresh is already running",
            ));
        }
        let claim = JobClaim(self);
        // A cancel from here on is meant for this job, also while it still prepares.
        self.cancel.store(false, Ordering::Release);
        Ok(LibraryJobGuard {
            _lock: self.lock.lock().await,
            _claim: claim,
        })
    }

    /// The cancel flag for the job that starts now. A job that began with [`Self::begin`] keeps a
    /// cancel that was asked for since then.
    pub(super) fn reset_cancel(&self) -> Arc<AtomicBool> {
        if !self.claimed.load(Ordering::Acquire) {
            self.cancel.store(false, Ordering::Release);
        }
        Arc::clone(&self.cancel)
    }

    pub(super) fn request_cancel(&self) -> bool {
        let running = self.current().running || self.claimed.load(Ordering::Acquire);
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
    let _guard = job.begin().await?;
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
    let backup = prepare_backup(app).await?;
    let result = run_refresh_backed_up(mode, Some(backup.clone()), app, state).await;
    prune_old_backups(&backup).await?;
    result
}

/// [`run_refresh`] with `backup` as the place for the copy it makes; `None` when the caller has
/// just made one.
pub(super) async fn run_refresh_backed_up(
    mode: RefreshMode,
    backup: Option<PathBuf>,
    app: &AppHandle,
    state: &AppState,
) -> Result<RefreshSummary, CommandError> {
    let job = state.jobs.library.clone();
    let cancel = job.reset_cancel();
    let roots = load_scan_roots(&state.db).await;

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
        backup,
        Some(cancel),
        move |p| emitter.publish(p),
    )
    .await;

    ProgressEmitter::new(app.clone(), job.clone()).finish();

    let summary = result.map_err(|e| CommandError::from(e).context("Library refresh failed"))?;
    let restored = restore_waiting_songs(&state.db).await;
    // A stopped refresh keeps what it has read so far.
    if restored > 0 || summary.has_changes() || (!summary.cancelled && mode == RefreshMode::Full) {
        state.jobs.cover_sync.notify.notify_one();
        let _ = app.emit(
            LIBRARY_TAGS_REFRESHED_EVENT,
            summary.change_count().max(restored),
        );
    }
    Ok(summary)
}

/// The answer of folder watching to single audio files: reads those that are there, and runs a
/// quick refresh only if a known one is gone, so an edited file needs no walk of the library.
/// Waits for a running library job.
pub(crate) async fn run_watched_paths(
    paths: Vec<PathBuf>,
    app: &AppHandle,
    state: &AppState,
) -> Result<(), CommandError> {
    if paths.is_empty() {
        return Ok(());
    }
    let _guard = state.jobs.library.lock.lock().await;
    let roots = load_scan_roots(&state.db).await;
    let backup = new_backup_path(app, WATCH_BACKUP_PREFIX).await?;
    let result = library::refresh_changed_paths(
        &state.scanner,
        &state.db,
        &roots,
        paths,
        Some(backup.clone()),
    )
    .await;
    prune_backups_in_parent(&backup, WATCH_BACKUP_PREFIX).await?;
    announce_watched_changes(&result?, app, state).await;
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
    announce_watched_changes(&result?, app, state).await;
    Ok(())
}

/// Tells the app what folder watching changed, if anything. The caller holds
/// `jobs.library.lock`.
async fn announce_watched_changes(summary: &RefreshSummary, app: &AppHandle, state: &AppState) {
    if !summary.has_changes() {
        return;
    }
    restore_waiting_songs(&state.db).await;
    state.jobs.cover_sync.notify.notify_one();
    // The UI reloads on any count above zero, removals included.
    let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, summary.change_count());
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

/// Gives new songs what a restored backup holds for them. Returns how many songs got something.
/// The caller holds `jobs.library.lock`.
async fn restore_waiting_songs(db: &Database) -> usize {
    match db.resolve_pending_restores().await {
        Ok(restored) => restored,
        Err(err) => {
            warn!("Restoring waiting songs from a backup failed: {err}");
            0
        }
    }
}

/// Regroups the library after a scan that wrote or removed `changed` tracks, and tidies the
/// database when they were many. The caller holds `jobs.library.lock`.
pub(super) async fn finish_scan_locked(state: &AppState, changed: usize) {
    regroup_library_locked(state).await;
    restore_waiting_songs(&state.db).await;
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

/// Regroups albums and artists once no other library job runs. For songs such a job may not have
/// seen, so that its own regrouping does not cover them.
pub async fn regroup_library_in_turn(state: &AppState) {
    let _guard = state.jobs.library.lock.lock().await;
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

#[cfg(test)]
#[path = "job_state_test.rs"]
mod tests;
