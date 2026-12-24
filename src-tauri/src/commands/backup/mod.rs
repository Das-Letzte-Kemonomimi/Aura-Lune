//! Backup files: creating one from the chosen parts, looking into one and restoring from it.

mod archive;
mod legacy;
mod media;

use super::error::CommandError;
use super::library::LIBRARY_TAGS_REFRESHED_EVENT;
use super::library_refresh::regroup_library_locked;
use super::paths::ensure_writable;
use crate::AppState;
pub use archive::{
    BACKUP_EXTENSION, Backup, InterfacePreferences, OpenedBackup, PartInfo, RESTORE_EXTENSIONS,
    THEME_EXTENSION, write_backup_file,
};
use serde::Serialize;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use storage::{BackupPart, Database, RestoreMode, RestoreSummary};
use tauri::{AppHandle, Emitter, Manager, State};
use tracing::info;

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
    if !domain::paths::has_allowed_extension(&destination, &[BACKUP_EXTENSION]) {
        return Err(CommandError::validation(format!(
            "A backup file must end in .{BACKUP_EXTENSION}"
        )));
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
        let target = ensure_writable(&destination)?;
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

/// Restores the chosen parts of a backup file. The caller holds the library job lock.
pub async fn restore_backup_file(
    db: &Database,
    data_dir: &Path,
    path: PathBuf,
    parts: BTreeSet<BackupPart>,
    mode: RestoreMode,
) -> Result<RestoreSummary, CommandError> {
    // The running app holds these in memory and would write its own values back.
    if parts.contains(&BackupPart::Settings) || parts.contains(&BackupPart::Sound) {
        return Err(CommandError::validation(
            "Settings and sound cannot be restored while the app is running",
        ));
    }
    let mut opened = open_backup(path).await?;
    opened.backup.contents.keep_only(&parts);
    opened.backup.interface = InterfacePreferences::default();
    if opened.backup.contents.parts().is_empty() {
        return Err(CommandError::validation(
            "The backup does not have the chosen parts",
        ));
    }
    let data_dir = data_dir.to_path_buf();
    let (contents, lost_media) = tokio::task::spawn_blocking(move || {
        let lost = media::restore_media(&mut opened, &data_dir)?;
        Ok::<_, CommandError>((opened.backup.contents, lost))
    })
    .await??;
    let mut summary = db.restore_backup(&contents, mode).await?;
    summary.skipped += lost_media;
    Ok(summary)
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

#[tauri::command]
pub async fn restore_backup(
    path: String,
    parts: BTreeSet<BackupPart>,
    mode: RestoreMode,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<RestoreSummary, CommandError> {
    info!("Tauri command: restore_backup({parts:?}, {mode:?})");
    let data_dir = app.path().app_data_dir()?;
    let _guard = state.jobs.library.lock.lock().await;
    let regroups = parts.contains(&BackupPart::Favourites);
    let summary = restore_backup_file(&state.db, &data_dir, path.into(), parts, mode).await?;
    if regroups {
        // Merged artists take effect when the library is grouped.
        regroup_library_locked(&state).await;
    }
    let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, summary.songs_matched);
    Ok(summary)
}
