//! Safety copies: the whole database, kept in `<app data>/backups/` before a step that cannot be
//! undone otherwise. A small JSON file next to each one holds why it was made and the preferences
//! the UI keeps in the web view's storage.

use crate::commands::backup::InterfacePreferences;
use crate::commands::error::CommandError;
use crate::commands::library_refresh::{next_backup_path, prune_backups};
use crate::fs_util::{StagedFile, write_atomic};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use storage::{BackupPart, Database};
use tracing::warn;

const PREFIX: &str = "safety-";
const COPIES_KEPT: usize = 5;
/// Damaged copies are kept as well, for the case that somebody can save more from them, but the
/// app cannot go back to one. So they have a limit of their own and never replace a good copy.
const DAMAGED_COPIES_KEPT: usize = 2;
/// Copies from before an update of the app, which do not push out the others.
const UPDATE_PREFIX: &str = "library-pre-update-";
const UPDATE_COPIES_KEPT: usize = 2;
/// Copies from before going back to an older version of the app, with a limit of their own too.
const DOWNGRADE_PREFIX: &str = "library-pre-downgrade-";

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
    /// The first start of a version that changes the database.
    AppUpdate,
    /// Going back to the previous version of the app.
    AppDowngrade,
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
    (UPDATE_PREFIX, CopyReason::AppUpdate),
    (DOWNGRADE_PREFIX, CopyReason::AppDowngrade),
];

/// The JSON file next to a copy.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct CopyDetails {
    reason: CopyReason,
    /// `None` for a copy made before the web view was there to tell.
    #[serde(default)]
    interface: Option<InterfacePreferences>,
    /// `None` for copies of versions that did not check it.
    #[serde(default)]
    damaged: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SafetyCopyDto {
    pub file_name: String,
    pub reason: CopyReason,
    /// Unix seconds.
    pub created_at: i64,
    pub size_bytes: u64,
    /// Whether the app cannot go back to it. `None` until [`list_checked_copies`] has looked.
    pub damaged: Option<bool>,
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

fn write_details(copy: &Path, details: &CopyDetails) -> Result<(), CommandError> {
    let json = serde_json::to_vec(details).map_err(|e| CommandError::internal(e.to_string()))?;
    Ok(write_atomic(&details_path(copy), json)?)
}

/// The preferences of the UI when `copy` was made; `None` for copies that do not have them.
pub(crate) fn interface_of(copy: &Path) -> Option<InterfacePreferences> {
    Some(read_details(copy)?.interface?.cleaned())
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
    let details = read_details(path);
    // Only SQLite writes the copies of scans and updates, never from the file as it is.
    let damaged = if file_name.starts_with(PREFIX) {
        details.as_ref().and_then(|details| details.damaged)
    } else {
        Some(false)
    };
    Some(SafetyCopyDto {
        reason: details.map_or(by_prefix, |details| details.reason),
        damaged,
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

/// Keeps what a check of `copy` found, so that the next list does not take the time again. A copy
/// without details stays without them: they would also bring preferences of the UI back.
fn note_damage(copy: &Path, damaged: bool) -> Result<(), CommandError> {
    let Some(details) = read_details(copy).filter(|_| copy.exists()) else {
        return Ok(());
    };
    write_details(
        copy,
        &CopyDetails {
            damaged: Some(damaged),
            ..details
        },
    )
}

/// [`list_copies`], after checking the copies of versions that did not note whether they are
/// damaged. That reads each of these files as a whole.
pub async fn list_checked_copies(data_dir: &Path) -> Result<Vec<SafetyCopyDto>, CommandError> {
    let dir = copies_dir(data_dir);
    let data_dir = data_dir.to_path_buf();
    let mut copies = tokio::task::spawn_blocking(move || list_copies(&data_dir)).await?;
    for copy in copies.iter_mut().filter(|copy| copy.damaged.is_none()) {
        let path = dir.join(&copy.file_name);
        let damaged = Database::is_file_damaged(&path).await;
        copy.damaged = Some(damaged);
        let noted = tokio::task::spawn_blocking(move || note_damage(&path, damaged)).await?;
        if let Err(e) = noted {
            warn!("Could not note the check of {}: {e}", copy.file_name);
        }
    }
    Ok(copies)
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

/// Deletes the old safety copies, good and damaged ones counted apart. Never the one called
/// `spared`.
async fn prune(data_dir: &Path, spared: Option<&str>) -> Result<(), CommandError> {
    let dir = copies_dir(data_dir);
    let (mut good, mut damaged) = (0, 0);
    let mut old = Vec::new();
    for copy in list_checked_copies(data_dir).await? {
        if !copy.file_name.starts_with(PREFIX) {
            continue;
        }
        let (count, limit) = if copy.damaged == Some(true) {
            (&mut damaged, DAMAGED_COPIES_KEPT)
        } else {
            (&mut good, COPIES_KEPT)
        };
        *count += 1;
        if *count > limit && Some(copy.file_name.as_str()) != spared {
            old.push(dir.join(copy.file_name));
        }
    }
    tokio::task::spawn_blocking(move || {
        for copy in old {
            if let Err(e) = delete_files(&copy) {
                warn!("Could not delete the old safety copy {copy:?}: {e}");
            }
        }
    })
    .await?;
    Ok(())
}

/// Puts a finished database file in place as a new copy.
fn keep_copy(
    staged: StagedFile,
    target: &Path,
    reason: CopyReason,
    interface: Option<InterfacePreferences>,
    damaged: bool,
) -> Result<(), CommandError> {
    let details = CopyDetails {
        reason,
        interface: interface.map(InterfacePreferences::cleaned),
        damaged: Some(damaged),
    };
    write_details(target, &details)?;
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
    // SQLite has written the file anew, so it is whole.
    tokio::task::spawn_blocking(move || keep_copy(staged, &target, reason, Some(interface), false))
        .await??;
    prune(data_dir, spared.as_deref()).await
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
    // Moves the latest changes into the main file, if SQLite still can.
    let _ = db.checkpoint().await;
    keep_file(data_dir, reason, Some(interface), spared).await
}

/// Keeps the database file as it is, for one that is too damaged for [`make_copy`].
pub(crate) async fn keep_file(
    data_dir: &Path,
    reason: CopyReason,
    interface: Option<InterfacePreferences>,
    spared: Option<String>,
) -> Result<(), CommandError> {
    let target = new_target(data_dir).await?;
    let database = data_dir.join(crate::setup::app_init::DATABASE_FILE);
    let staged = StagedFile::beside(&target);
    tokio::fs::copy(database, staged.path())
        .await
        .map_err(|e| {
            CommandError::from(e).context("Nothing was changed: could not make a safety copy")
        })?;
    let damaged = Database::is_file_damaged(staged.path()).await;
    tokio::task::spawn_blocking(move || keep_copy(staged, &target, reason, interface, damaged))
        .await??;
    prune(data_dir, spared.as_deref()).await
}

/// Keeps a copy of the library when this version is about to update it. Nobody has it open yet.
pub(crate) async fn make_copy_before_update(data_dir: &Path) -> Result<(), CommandError> {
    let database = data_dir.join(crate::setup::app_init::DATABASE_FILE);
    if !Database::is_outdated(&database).await? {
        return Ok(());
    }
    let dir = copies_dir(data_dir);
    let target = {
        let dir = dir.clone();
        tokio::task::spawn_blocking(move || next_backup_path(&dir, UPDATE_PREFIX)).await??
    };
    let staged = StagedFile::beside(&target);
    Database::copy_file(&database, staged.path()).await?;
    tokio::task::spawn_blocking(move || {
        staged.persist(&target)?;
        prune_backups(&dir, UPDATE_PREFIX, UPDATE_COPIES_KEPT);
        Ok(())
    })
    .await?
}

/// Keeps a copy of the library before an older version of the app gets it.
pub async fn make_copy_before_downgrade(
    db: &Database,
    data_dir: &Path,
) -> Result<(), CommandError> {
    let dir = copies_dir(data_dir);
    let target = {
        let dir = dir.clone();
        tokio::task::spawn_blocking(move || next_backup_path(&dir, DOWNGRADE_PREFIX)).await??
    };
    let staged = StagedFile::beside(&target);
    db.library_backup_into(staged.path()).await.map_err(|e| {
        CommandError::from(e).context("Nothing was changed: could not make a safety copy")
    })?;
    tokio::task::spawn_blocking(move || {
        staged.persist(&target)?;
        prune_backups(&dir, DOWNGRADE_PREFIX, UPDATE_COPIES_KEPT);
        Ok(())
    })
    .await?
}

/// The newest copy that this version can go back to.
pub(crate) async fn newest_good_copy(
    data_dir: &Path,
) -> Result<Option<SafetyCopyDto>, CommandError> {
    let dir = copies_dir(data_dir);
    let data_dir = data_dir.to_path_buf();
    let copies = tokio::task::spawn_blocking(move || list_copies(&data_dir)).await?;
    for copy in copies {
        if copy.damaged == Some(true) {
            continue;
        }
        match Database::check_file(&dir.join(&copy.file_name)).await {
            Ok(()) => return Ok(Some(copy)),
            Err(e) => warn!("Cannot go back to {}: {e}", copy.file_name),
        }
    }
    Ok(None)
}
