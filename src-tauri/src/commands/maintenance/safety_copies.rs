//! Safety copies: the whole database, kept in `<app data>/backups/` before a step that cannot be
//! undone otherwise. A small JSON file next to each one holds why it was made and the preferences
//! the UI keeps in the web view's storage.

use crate::commands::backup::InterfacePreferences;
use crate::commands::error::CommandError;
use crate::commands::library_refresh::next_backup_path;
use crate::fs_util::{StagedFile, write_atomic};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use storage::{BackupPart, Database};
use tracing::warn;

const PREFIX: &str = "safety-";
const COPIES_KEPT: usize = 5;

/// What was about to happen when a copy was made.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CopyReason {
    RebuildLibrary,
    ResetSettings,
    ResetSound,
    ResetThemes,
    ResetPlaylists,
    ResetFavourites,
    ResetPlays,
    ResetEverything,
    RepairDatabase,
    RestoreBackup,
    RestoreCopy,
    /// A full scan, or removing a music folder.
    LibraryRefresh,
    WatchedFolders,
    LibraryRegroup,
    #[serde(other)]
    Unknown,
}

impl CopyReason {
    pub fn reset_of(part: BackupPart) -> Self {
        match part {
            BackupPart::Settings => Self::ResetSettings,
            BackupPart::Sound => Self::ResetSound,
            BackupPart::Themes => Self::ResetThemes,
            BackupPart::Playlists => Self::ResetPlaylists,
            BackupPart::Favourites => Self::ResetFavourites,
            BackupPart::Plays => Self::ResetPlays,
        }
    }
}

/// File name prefixes of the copies, and what the ones without a JSON file were made for.
const PREFIXES: &[(&str, CopyReason)] = &[
    (PREFIX, CopyReason::Unknown),
    ("library-pre-refresh-", CopyReason::LibraryRefresh),
    ("library-pre-watch-", CopyReason::WatchedFolders),
    ("library-pre-regroup-", CopyReason::LibraryRegroup),
];

/// The JSON file next to a copy.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct CopyDetails {
    reason: CopyReason,
    interface: InterfacePreferences,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SafetyCopyDto {
    pub file_name: String,
    pub reason: CopyReason,
    /// Unix seconds.
    pub created_at: i64,
    pub size_bytes: u64,
}

pub(crate) fn copies_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("backups")
}

fn details_path(copy: &Path) -> PathBuf {
    copy.with_extension("json")
}

fn read_details(copy: &Path) -> Option<CopyDetails> {
    serde_json::from_slice(&std::fs::read(details_path(copy)).ok()?).ok()
}

/// The preferences of the UI when `copy` was made; `None` for copies that do not have them.
pub(crate) fn interface_of(copy: &Path) -> Option<InterfacePreferences> {
    read_details(copy).map(|details| details.interface.cleaned())
}

/// Reads a copy's facts from its file name (`<prefix><unix seconds>[-n].db`) and its JSON file.
fn describe(path: &Path) -> Option<SafetyCopyDto> {
    let file_name = path.file_name()?.to_str()?;
    let stem = file_name.strip_suffix(".db")?;
    let (stamp, by_prefix) = PREFIXES
        .iter()
        .find_map(|(prefix, reason)| Some((stem.strip_prefix(prefix)?, *reason)))?;
    let created_at = stamp.split('-').next()?.parse().ok()?;
    let meta = std::fs::symlink_metadata(path)
        .ok()
        .filter(|m| m.is_file())?;
    Some(SafetyCopyDto {
        reason: read_details(path).map_or(by_prefix, |details| details.reason),
        file_name: file_name.to_string(),
        created_at,
        size_bytes: meta.len(),
    })
}

/// Every copy in the folder, newest first.
pub fn list_copies(data_dir: &Path) -> Vec<SafetyCopyDto> {
    let Ok(entries) = std::fs::read_dir(copies_dir(data_dir)) else {
        return Vec::new();
    };
    let mut copies: Vec<_> = entries
        .flatten()
        .filter_map(|entry| describe(&entry.path()))
        .collect();
    copies.sort_by(|a, b| {
        (b.created_at, b.file_name.len(), &b.file_name).cmp(&(
            a.created_at,
            a.file_name.len(),
            &a.file_name,
        ))
    });
    copies
}

/// The path of a listed copy. Any other name is refused, so the UI cannot name another file.
pub fn find_copy(data_dir: &Path, file_name: &str) -> Result<PathBuf, CommandError> {
    if !list_copies(data_dir)
        .iter()
        .any(|copy| copy.file_name == file_name)
    {
        return Err(CommandError::not_found("This safety copy no longer exists"));
    }
    Ok(copies_dir(data_dir).join(file_name))
}

fn delete_files(copy: &Path) -> std::io::Result<()> {
    std::fs::remove_file(copy)?;
    let _ = std::fs::remove_file(details_path(copy));
    Ok(())
}

pub fn delete_copy(data_dir: &Path, file_name: &str) -> Result<(), CommandError> {
    Ok(delete_files(&find_copy(data_dir, file_name)?)?)
}

/// Deletes all but the newest safety copies, never the one called `spared`.
fn prune(data_dir: &Path, spared: Option<&str>) {
    let old = list_copies(data_dir)
        .into_iter()
        .filter(|copy| copy.file_name.starts_with(PREFIX))
        .skip(COPIES_KEPT)
        .filter(|copy| Some(copy.file_name.as_str()) != spared);
    for copy in old {
        if let Err(e) = delete_files(&copies_dir(data_dir).join(&copy.file_name)) {
            warn!(
                "Could not delete the old safety copy {}: {e}",
                copy.file_name
            );
        }
    }
}

/// Puts a finished database file in place as a new copy.
fn keep_copy(
    staged: StagedFile,
    target: &Path,
    reason: CopyReason,
    interface: InterfacePreferences,
) -> Result<(), CommandError> {
    let details = CopyDetails {
        reason,
        interface: interface.cleaned(),
    };
    let json = serde_json::to_vec(&details).map_err(|e| CommandError::internal(e.to_string()))?;
    write_atomic(&details_path(target), json)?;
    if let Err(e) = staged.persist(target) {
        let _ = std::fs::remove_file(details_path(target));
        return Err(e.into());
    }
    Ok(())
}

async fn new_target(data_dir: &Path) -> Result<PathBuf, CommandError> {
    let dir = copies_dir(data_dir);
    tokio::task::spawn_blocking(move || next_backup_path(&dir, PREFIX)).await?
}

/// Keeps a copy of the database before `reason` changes it. The caller must not go on when this
/// fails. `spared` is a copy that is about to be used and must not make room for the new one.
pub async fn make_copy(
    db: &Database,
    data_dir: &Path,
    reason: CopyReason,
    interface: InterfacePreferences,
    spared: Option<String>,
) -> Result<(), CommandError> {
    let target = new_target(data_dir).await?;
    let staged = StagedFile::beside(&target);
    db.library_backup_into(staged.path()).await.map_err(|e| {
        CommandError::from(e).context("Nothing was changed: could not make a safety copy")
    })?;
    let data_dir = data_dir.to_path_buf();
    tokio::task::spawn_blocking(move || {
        keep_copy(staged, &target, reason, interface)?;
        prune(&data_dir, spared.as_deref());
        Ok(())
    })
    .await?
}

/// [`make_copy`] for a database that may be damaged: keeps the file as it is when SQLite cannot
/// write a copy.
pub async fn make_copy_of_damaged(
    db: &Database,
    data_dir: &Path,
    reason: CopyReason,
    interface: InterfacePreferences,
    spared: Option<String>,
) -> Result<(), CommandError> {
    let copied = make_copy(db, data_dir, reason, interface.clone(), spared.clone()).await;
    let Err(e) = copied else {
        return Ok(());
    };
    warn!("{e}; keeping the database file as it is");
    keep_damaged_file(db, data_dir, reason, interface, spared).await
}

/// Keeps the file of a database that is too damaged for [`make_copy`], as it is.
async fn keep_damaged_file(
    db: &Database,
    data_dir: &Path,
    reason: CopyReason,
    interface: InterfacePreferences,
    spared: Option<String>,
) -> Result<(), CommandError> {
    let target = new_target(data_dir).await?;
    // Moves the latest changes into the main file, if SQLite still can.
    let _ = db.checkpoint().await;
    let data_dir = data_dir.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let staged = StagedFile::beside(&target);
        std::fs::copy(
            data_dir.join(crate::setup::app_init::DATABASE_FILE),
            staged.path(),
        )
        .map_err(|e| {
            CommandError::from(e).context("Nothing was changed: could not make a safety copy")
        })?;
        keep_copy(staged, &target, reason, interface)?;
        prune(&data_dir, spared.as_deref());
        Ok(())
    })
    .await?
}
