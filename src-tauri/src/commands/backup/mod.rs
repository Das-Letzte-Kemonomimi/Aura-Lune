//! Backup files: creating one from the chosen parts, looking into one and restoring from it.

mod archive;
mod legacy;
mod media;
mod theme_file;

use super::error::CommandError;
use super::library::LIBRARY_TAGS_REFRESHED_EVENT;
use super::library_refresh::regroup_library_locked;
use super::maintenance::jobs::PendingJob;
use super::maintenance::safety_copies::{CopyReason, make_copy};
use super::maintenance::{ensure_can_restart, needs_restart, restart_for};
use super::paths::{ensure_readable, ensure_writable};
use super::updates::is_update_waiting;
use crate::AppState;
use crate::fs_util::StagedFile;
use crate::setup::playback_ticker::drop_open_play;
pub use archive::{
    BACKUP_EXTENSION, Backup, InterfacePreferences, OpenedBackup, PartInfo, RESTORE_EXTENSIONS,
    THEME_EXTENSION, write_backup_file,
};
use serde::Serialize;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use storage::{BackupPart, Database, RestoreMode, RestoreSummary};
use tauri::{AppHandle, Emitter, Manager, State};
pub use theme_file::{ImportedThemeDto, export_theme_file, import_theme_file};
use tracing::{info, warn};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CreatedBackupDto {
    pub path: String,
    pub size_bytes: u64,
    pub parts: Vec<PartInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BackupPreviewDto {
    /// Empty for a single theme that an older version exported.
    pub app_version: String,
    /// Unix seconds; 0 when the file does not say.
    pub created_at: i64,
    pub parts: Vec<PartInfo>,
    pub songs_total: usize,
    /// Songs of the backup that are in this library now.
    pub songs_matched: usize,
}

/// The path to write a file with the ending `extension` to. Save dialogs on Linux do not add a missing
/// ending, and then have not asked whether the file with that ending may be replaced either.
fn checked_destination(destination: PathBuf, extension: &str) -> Result<PathBuf, CommandError> {
    if domain::paths::has_allowed_extension(&destination, &[extension]) {
        return ensure_writable(&destination);
    }
    let mut name = destination.into_os_string();
    name.push(format!(".{extension}"));
    let target = ensure_writable(Path::new(&name))?;
    // The document portal granted the name without the ending, and only that one reaches the user.
    if domain::paths::is_picked_portal_file(&target) {
        return Err(CommandError::validation(format!(
            "The file name must end with .{extension}. Save again with that ending."
        )));
    }
    if target.exists() {
        return Err(CommandError::validation(format!(
            "{} already exists. Choose another name.",
            target.display()
        )));
    }
    Ok(target)
}

/// Writes the chosen parts to `destination`. Sign-ins are never part of a backup.
pub async fn create_backup_file(
    db: &Database,
    data_dir: PathBuf,
    destination: PathBuf,
    parts: BTreeSet<BackupPart>,
    interface: InterfacePreferences,
) -> Result<CreatedBackupDto, CommandError> {
    if parts.is_empty() {
        return Err(CommandError::validation("Choose what to back up"));
    }
    let mut interface = interface.cleaned();
    if !parts.contains(&BackupPart::Settings) {
        interface.settings.clear();
    }
    if !parts.contains(&BackupPart::Sound) {
        interface.sound.clear();
    }
    let backup = Backup {
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        created_at: crate::clock::since_epoch().as_secs() as i64,
        contents: db.read_backup(&parts).await?,
        interface,
    };
    tokio::task::spawn_blocking(move || {
        let target = checked_destination(destination, BACKUP_EXTENSION)?;
        let size_bytes = write_backup_file(&target, &backup, &data_dir)?;
        Ok(CreatedBackupDto {
            path: target.display().to_string(),
            size_bytes,
            parts: backup.part_infos(),
        })
    })
    .await?
}

async fn open_backup(path: PathBuf) -> Result<OpenedBackup, CommandError> {
    tokio::task::spawn_blocking(move || OpenedBackup::open(&path)).await?
}

/// What a backup file holds and how many of its songs are in this library.
pub async fn inspect_backup_file(
    db: &Database,
    path: PathBuf,
) -> Result<BackupPreviewDto, CommandError> {
    let backup = open_backup(path).await?.backup;
    let used = backup.contents.used_tracks();
    let found = db.match_backup_tracks(&backup.contents.tracks).await?;
    Ok(BackupPreviewDto {
        parts: backup.part_infos(),
        songs_total: used.len(),
        songs_matched: used.iter().filter(|&&index| found[index].is_some()).count(),
        app_version: backup.app_version,
        created_at: backup.created_at,
    })
}

/// What [`restore_backup_file`] did.
#[derive(Debug)]
pub struct RestoredBackup {
    pub summary: RestoreSummary,
    /// The preferences of the restored parts, for the UI to take over.
    pub interface: InterfacePreferences,
}

/// Opens a backup and drops everything but the chosen parts.
async fn open_parts(
    path: PathBuf,
    parts: &BTreeSet<BackupPart>,
) -> Result<OpenedBackup, CommandError> {
    let mut opened = open_backup(path).await?;
    let backup = &mut opened.backup;
    backup.contents.keep_only(parts);
    if !parts.contains(&BackupPart::Settings) {
        backup.interface.settings.clear();
    }
    if !parts.contains(&BackupPart::Sound) {
        backup.interface.sound.clear();
    }
    if backup.contents.parts().is_empty() {
        return Err(CommandError::validation(
            "The backup does not have the chosen parts",
        ));
    }
    Ok(opened)
}

/// Restores the chosen parts of a backup file. The caller holds the library job lock, or nothing
/// else runs yet. Settings and sound must not be restored while the app runs: it holds them in
/// memory and would write its own values back.
pub async fn restore_backup_file(
    db: &Database,
    data_dir: &Path,
    path: PathBuf,
    parts: BTreeSet<BackupPart>,
    mode: RestoreMode,
) -> Result<RestoredBackup, CommandError> {
    let mut opened = open_parts(path, &parts).await?;
    let data_dir = data_dir.to_path_buf();
    let (backup, lost_media) = tokio::task::spawn_blocking(move || {
        let lost = media::restore_media(&mut opened, &data_dir)?;
        Ok::<_, CommandError>((opened.backup, lost))
    })
    .await??;
    let mut summary = db.restore_backup(&backup.contents, mode).await?;
    summary.skipped += lost_media;
    Ok(RestoredBackup {
        summary,
        interface: backup.interface.cleaned(),
    })
}

/// Copies the backup to where the next start finds it, also when the listener's file is on a drive
/// that is gone by then. Returns the name of the copy.
async fn stage_backup(
    data_dir: &Path,
    path: PathBuf,
    parts: &BTreeSet<BackupPart>,
) -> Result<String, CommandError> {
    open_parts(path.clone(), parts).await?;
    let data_dir = data_dir.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let source = ensure_readable(&path, RESTORE_EXTENSIONS)?;
        let extension = source.extension().unwrap_or_default().to_string_lossy();
        let file_name = format!("pending-restore.{extension}");
        let target = data_dir.join(&file_name);
        let staged = StagedFile::beside(&target);
        std::fs::copy(&source, staged.path())?;
        staged.persist(&target)?;
        Ok(file_name)
    })
    .await?
}

/// Makes everything ready for restoring `parts`: checks the backup, keeps a safety copy and, for
/// parts that need a restart, copies the backup to where the next start finds it. Returns the name
/// of that copy. The caller holds the library job lock.
pub async fn prepare_restore(
    db: &Database,
    data_dir: &Path,
    path: PathBuf,
    parts: &BTreeSet<BackupPart>,
    interface: InterfacePreferences,
    update_waiting: bool,
) -> Result<Option<String>, CommandError> {
    let staged = if parts.iter().any(|part| needs_restart(*part)) {
        ensure_can_restart(update_waiting)?;
        Some(stage_backup(data_dir, path, parts).await?)
    } else {
        open_parts(path, parts).await?;
        None
    };
    // The file can be read, so the restore will most likely happen.
    let copied = make_copy(db, data_dir, CopyReason::RestoreBackup, interface, None).await;
    if let (Err(_), Some(file_name)) = (&copied, &staged) {
        remove_staged(data_dir, file_name).await;
    }
    copied?;
    Ok(staged)
}

/// Removes what [`stage_backup`] left for a restore that does not happen.
async fn remove_staged(data_dir: &Path, file_name: &str) {
    if let Err(e) = tokio::fs::remove_file(data_dir.join(file_name)).await {
        warn!("Could not remove the copy of a backup that is not restored: {e}");
    }
}

#[tauri::command]
pub async fn create_backup(
    destination: String,
    parts: BTreeSet<BackupPart>,
    interface: InterfacePreferences,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CreatedBackupDto, CommandError> {
    info!("Tauri command: create_backup({parts:?})");
    let data_dir = app.path().app_data_dir()?;
    create_backup_file(&state.db, data_dir, destination.into(), parts, interface).await
}

#[tauri::command]
pub async fn inspect_backup(
    path: String,
    state: State<'_, AppState>,
) -> Result<BackupPreviewDto, CommandError> {
    inspect_backup_file(&state.db, path.into()).await
}

/// Restores parts of a backup after keeping a safety copy. Returns `None` when the app restarts to
/// do it, which settings and sound need.
#[tauri::command]
pub async fn restore_backup(
    path: String,
    parts: BTreeSet<BackupPart>,
    mode: RestoreMode,
    interface: InterfacePreferences,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<RestoreSummary>, CommandError> {
    info!("Tauri command: restore_backup({parts:?}, {mode:?})");
    let data_dir = app.path().app_data_dir()?;
    let _guard = state.jobs.library.begin().await?;
    let path = PathBuf::from(path);
    let staged = prepare_restore(
        &state.db,
        &data_dir,
        path.clone(),
        &parts,
        interface,
        is_update_waiting(),
    )
    .await?;
    if let Some(file_name) = staged {
        let job = PendingJob::RestoreBackup {
            file_name: file_name.clone(),
            parts,
            mode,
        };
        if let Err(e) = restart_for(&app, &data_dir, job).await {
            remove_staged(&data_dir, &file_name).await;
            return Err(e);
        }
        return Ok(None);
    }

    let regroups = parts.contains(&BackupPart::Favourites);
    let summary = {
        // Replacing the plays must not leave the play of the current song behind.
        let _writes = match (mode, parts.contains(&BackupPart::Plays)) {
            (RestoreMode::Replace, true) => Some(drop_open_play().await),
            _ => None,
        };
        restore_backup_file(&state.db, &data_dir, path, parts, mode)
            .await?
            .summary
    };
    if regroups {
        // Merged artists take effect when the library is grouped.
        regroup_library_locked(&state).await;
    }
    let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, summary.songs_matched);
    Ok(Some(summary))
}

/// Songs of restored backups that are not in the library yet.
#[tauri::command]
pub async fn count_waiting_songs(state: State<'_, AppState>) -> Result<i64, CommandError> {
    Ok(state.db.count_pending_restores().await?)
}

#[tauri::command]
pub async fn discard_waiting_songs(state: State<'_, AppState>) -> Result<(), CommandError> {
    info!("Tauri command: discard_waiting_songs");
    let _guard = state.jobs.library.lock.lock().await;
    state.db.discard_pending_restores().await?;
    Ok(())
}

#[tauri::command]
pub async fn export_theme(
    theme_id: String,
    destination: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    export_theme_file(&state.db, data_dir, &theme_id, destination.into()).await
}

#[tauri::command]
pub async fn import_theme(
    path: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ImportedThemeDto, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    import_theme_file(&state.db, data_dir, path.into()).await
}
