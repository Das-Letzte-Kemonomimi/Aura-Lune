//! Copies of the database taken before a step that removes or regroups tracks.

use super::*;
use crate::commands::maintenance::jobs::{JOB_FILE, PendingJob};

/// Pre-refresh database copies kept in `<app data>/backups/`.
const BACKUPS_KEPT: usize = 3;
const BACKUP_PREFIX: &str = "library-pre-refresh-";
/// Copies taken by folder watching rotate on their own, so deleting a few files cannot push
/// out the copy from before a full scan.
pub(super) const WATCH_BACKUP_PREFIX: &str = "library-pre-watch-";
/// The copy from before new grouping rules were applied.
pub(super) const REGROUP_BACKUP_PREFIX: &str = "library-pre-regroup-";

/// A new file name in `<app data>/backups/` for a copy taken before a destructive step.
pub(in crate::commands) async fn prepare_backup(app: &AppHandle) -> Result<PathBuf, CommandError> {
    new_backup_path(app, BACKUP_PREFIX).await
}

pub(super) async fn new_backup_path(
    app: &AppHandle,
    prefix: &'static str,
) -> Result<PathBuf, CommandError> {
    let backups_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| CommandError::internal(format!("App data directory unavailable: {e}")))?
        .join("backups");
    tokio::task::spawn_blocking(move || next_backup_path(&backups_dir, prefix)).await?
}

pub(in crate::commands) async fn prune_old_backups(backup: &Path) -> Result<(), CommandError> {
    prune_backups_in_parent(backup, BACKUP_PREFIX).await
}

pub(super) async fn prune_backups_in_parent(
    backup: &Path,
    prefix: &'static str,
) -> Result<(), CommandError> {
    if let Some(dir) = backup.parent().map(Path::to_path_buf) {
        tokio::task::spawn_blocking(move || prune_backups(&dir, prefix, BACKUPS_KEPT)).await?;
    }
    Ok(())
}

/// A fresh, not yet existing backup file name in `dir` (created if needed).
pub(in crate::commands) fn next_backup_path(
    dir: &Path,
    prefix: &str,
) -> Result<PathBuf, CommandError> {
    std::fs::create_dir_all(dir)?;
    let stamp = crate::clock::since_epoch().as_secs();
    let mut candidate = dir.join(format!("{prefix}{stamp}.db"));
    let mut n = 1;
    while candidate.exists() {
        candidate = dir.join(format!("{prefix}{stamp}-{n}.db"));
        n += 1;
    }
    Ok(candidate)
}

/// The copy in `backups_dir` that a restore will take at the next start. The job stays in place.
fn copy_to_restore(backups_dir: &Path) -> Option<PathBuf> {
    let json = std::fs::read(backups_dir.parent()?.join(JOB_FILE)).ok()?;
    match serde_json::from_slice(&json) {
        Ok(PendingJob::RestoreCopy { file_name }) => Some(backups_dir.join(file_name)),
        _ => None,
    }
}

/// Keeps the `keep` newest backups named `prefix…` in `dir` and deletes the older ones, except
/// for one that a restore is waiting for.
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
    let to_restore = copy_to_restore(dir);
    for (_, path) in backups.into_iter().skip(keep) {
        if to_restore.as_ref() == Some(&path) {
            continue;
        }
        if let Err(err) = std::fs::remove_file(&path) {
            warn!("Could not delete old backup {}: {err}", path.display());
        }
    }
}
