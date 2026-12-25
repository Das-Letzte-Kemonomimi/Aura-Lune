//! Settings → Backup & Reset: resetting parts of the data, rebuilding the library and going back
//! to a safety copy. Each of them keeps a safety copy first and changes nothing without one.
//! The repair tools are in [`repair`].

pub mod jobs;
pub mod repair;
pub mod safety_copies;

use super::backup::InterfacePreferences;
use super::error::CommandError;
use super::integrations::search::secrets::forget_sign_ins;
use super::library::LIBRARY_TAGS_REFRESHED_EVENT;
use super::library_refresh::{regroup_library_locked, run_refresh_backed_up};
use super::updates::is_update_waiting;
use crate::AppState;
use crate::platform::secrets::default_secret_store;
use crate::setup::playback_ticker::drop_open_play;
use jobs::{MaintenanceResult, PendingJob, put_job, take_result};
use library::{RefreshMode, RefreshSummary};
use safety_copies::{
    CopyReason, SafetyCopyDto, delete_copy, find_copy, list_copies, make_copy, make_copy_of_damaged,
};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::Duration;
use storage::{BackupPart, Database};
use tauri::{AppHandle, Emitter, Manager, State};
use tracing::{info, warn};

/// Long enough to type the password of a locked keyring.
const KEYRING_PATIENCE: Duration = Duration::from_secs(30);

/// What "Reset…" empties.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResetTarget {
    Settings,
    Sound,
    Themes,
    Playlists,
    Favourites,
    Plays,
    Everything,
}

impl ResetTarget {
    /// The part this empties; `None` is all of them and the library.
    pub fn part(self) -> Option<BackupPart> {
        match self {
            Self::Settings => Some(BackupPart::Settings),
            Self::Sound => Some(BackupPart::Sound),
            Self::Themes => Some(BackupPart::Themes),
            Self::Playlists => Some(BackupPart::Playlists),
            Self::Favourites => Some(BackupPart::Favourites),
            Self::Plays => Some(BackupPart::Plays),
            Self::Everything => None,
        }
    }
}

/// Whether the running app holds this part in memory and would write its own values back.
pub(super) fn needs_restart(part: BackupPart) -> bool {
    matches!(part, BackupPart::Settings | BackupPart::Sound)
}

/// Fails while an update waits: a restart would install it instead of doing the job.
pub(super) fn ensure_can_restart(update_waiting: bool) -> Result<(), CommandError> {
    if !update_waiting {
        return Ok(());
    }
    Err(CommandError::validation(
        "An update is waiting to be installed. Restart Aura-Lune first, then try again.",
    ))
}

/// Leaves `job` for the next start and restarts the app the normal way.
pub(super) async fn restart_for(
    app: &AppHandle,
    data_dir: &Path,
    job: PendingJob,
) -> Result<(), CommandError> {
    // Again: an update may have been downloaded since the caller checked.
    ensure_can_restart(is_update_waiting())?;
    let data_dir = data_dir.to_path_buf();
    tokio::task::spawn_blocking(move || put_job(&data_dir, &job)).await??;
    info!("Restarting for maintenance");
    app.request_restart();
    Ok(())
}

/// Empties one part or everything. Returns whether the app restarts to do it.
#[tauri::command]
pub async fn reset_data(
    target: ResetTarget,
    interface: InterfacePreferences,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    info!("Tauri command: reset_data({target:?})");
    let data_dir = app.path().app_data_dir()?;
    let part = target.part().filter(|part| !needs_restart(*part));
    if part.is_none() {
        ensure_can_restart(is_update_waiting())?;
    }
    let _guard = state.jobs.library.begin().await?;
    let reason = target
        .part()
        .map_or(CopyReason::ResetEverything, CopyReason::reset_of);
    make_copy(&state.db, &data_dir, reason, interface, None).await?;

    let Some(part) = part else {
        if target == ResetTarget::Everything {
            // Not at the start: before there is a window, a locked keyring would look like a crash.
            forget_sign_ins(default_secret_store(), KEYRING_PATIENCE).await?;
        }
        restart_for(&app, &data_dir, PendingJob::Reset { target }).await?;
        return Ok(true);
    };
    {
        // The song that plays now would otherwise bring its play back.
        let _writes = drop_open_play().await;
        state.db.reset_part(part).await?;
    }
    if part == BackupPart::Favourites {
        // Artists that were merged by hand come apart.
        regroup_library_locked(&state).await;
    }
    let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, 1usize);
    Ok(false)
}

/// Gives albums without a cover their old one back, if its file is still there.
async fn keep_old_covers(db: &Database, covers: Vec<(i64, String)>) -> Result<(), CommandError> {
    let usable = tokio::task::spawn_blocking(move || {
        covers
            .into_iter()
            .filter(|(_, cover)| Path::new(cover).is_file())
            .collect::<Vec<_>>()
    })
    .await?;
    Ok(db.fill_album_covers(&usable).await?)
}

/// Reads the whole library anew from the music folders. The songs keep their rows, so favourites,
/// ratings, plays and playlists stay with them.
#[tauri::command]
pub async fn rebuild_library(
    interface: InterfacePreferences,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<RefreshSummary, CommandError> {
    info!("Tauri command: rebuild_library");
    let data_dir = app.path().app_data_dir()?;
    let _guard = state.jobs.library.begin().await?;
    make_copy(
        &state.db,
        &data_dir,
        CopyReason::RebuildLibrary,
        interface,
        None,
    )
    .await?;
    let covers = state.db.clear_derived_data().await?;
    let result = run_refresh_backed_up(RefreshMode::Full, None, &app, &state).await;
    // Covers from the internet, and those of songs on a drive that is not connected.
    if let Err(e) = keep_old_covers(&state.db, covers).await {
        warn!("Could not bring back the old album covers: {e}");
    }
    state.sound_analysis.wake();
    let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, 1usize);
    result
}

#[tauri::command]
pub async fn list_safety_copies(app: AppHandle) -> Result<Vec<SafetyCopyDto>, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    Ok(tokio::task::spawn_blocking(move || list_copies(&data_dir)).await?)
}

#[tauri::command]
pub async fn delete_safety_copy(file_name: String, app: AppHandle) -> Result<(), CommandError> {
    info!("Tauri command: delete_safety_copy({file_name:?})");
    let data_dir = app.path().app_data_dir()?;
    tokio::task::spawn_blocking(move || delete_copy(&data_dir, &file_name)).await?
}

/// Restarts the app with the database of a safety copy. The current one is kept as another copy.
#[tauri::command]
pub async fn restore_safety_copy(
    file_name: String,
    interface: InterfacePreferences,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: restore_safety_copy({file_name:?})");
    let data_dir = app.path().app_data_dir()?;
    ensure_can_restart(is_update_waiting())?;
    let _guard = state.jobs.library.begin().await?;
    let copy = {
        let (data_dir, file_name) = (data_dir.clone(), file_name.clone());
        tokio::task::spawn_blocking(move || find_copy(&data_dir, &file_name)).await??
    };
    Database::check_file(&copy).await?;
    // A damaged database is a good reason to go back to a copy.
    make_copy_of_damaged(
        &state.db,
        &data_dir,
        CopyReason::RestoreCopy,
        interface,
        Some(file_name.clone()),
    )
    .await?;
    restart_for(&app, &data_dir, PendingJob::RestoreCopy { file_name }).await
}

/// What the maintenance at this start did. Only the first caller gets it.
#[tauri::command]
pub async fn take_maintenance_result(
    app: AppHandle,
) -> Result<Option<MaintenanceResult>, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    Ok(tokio::task::spawn_blocking(move || take_result(&data_dir)).await?)
}
