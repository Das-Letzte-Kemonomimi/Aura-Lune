//! Putting another database file in the place of the current one.
//!
//! The new file is copied beside the current one and opened there first, so a copy that turns out
//! to be unusable changes nothing. The swap itself is a few renames, and the main file moves out
//! first and comes back last: when it is missing, the app was stopped halfway.

use crate::commands::error::CommandError;
use std::io;
use std::path::{Path, PathBuf};
use storage::Database;
use tracing::warn;

/// The write-ahead log and its index belong to the main file.
const COMPANIONS: [&str; 2] = ["-wal", "-shm"];

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

fn incoming(db_path: &Path) -> PathBuf {
    with_suffix(db_path, ".incoming")
}

fn previous(db_path: &Path) -> PathBuf {
    with_suffix(db_path, ".previous")
}

fn rename_if_there(from: &Path, to: &Path) -> io::Result<()> {
    match std::fs::rename(from, to) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn remove_database(path: &Path) {
    for suffix in COMPANIONS.into_iter().chain([""]) {
        let _ = std::fs::remove_file(with_suffix(path, suffix));
    }
}

/// Whether the database is still where an interrupted swap moved it to. Opening `db_path` would
/// create an empty one then, and the next start would take the old one for a leftover.
pub fn old_database_waits(db_path: &Path) -> bool {
    !db_path.is_file() && previous(db_path).is_file()
}

/// Brings the old database back if its replacement never arrived, and removes what a swap that
/// was cut short left behind.
pub fn finish_interrupted_swap(db_path: &Path) -> io::Result<()> {
    let old = previous(db_path);
    if old_database_waits(db_path) {
        warn!("Bringing back the database of an interrupted restore");
        for suffix in COMPANIONS {
            rename_if_there(&with_suffix(&old, suffix), &with_suffix(db_path, suffix))?;
        }
        std::fs::rename(&old, db_path)?;
    }
    remove_database(&old);
    remove_database(&incoming(db_path));
    Ok(())
}

fn swap(db_path: &Path) -> io::Result<()> {
    let old = previous(db_path);
    rename_if_there(db_path, &old)?;
    for suffix in COMPANIONS {
        rename_if_there(&with_suffix(db_path, suffix), &with_suffix(&old, suffix))?;
    }
    std::fs::rename(incoming(db_path), db_path)
}

async fn prepare(copy: &Path, incoming: &Path) -> Result<(), CommandError> {
    Database::check_file(copy).await?;
    std::fs::copy(copy, incoming).map_err(CommandError::from)?;
    // Older copies are brought up to date here, where a failure does no harm.
    Database::open(incoming).await?.close().await;
    // Windows flushes only files that are open for writing.
    std::fs::OpenOptions::new()
        .write(true)
        .open(incoming)
        .and_then(|file| file.sync_all())
        .map_err(CommandError::from)
}

/// Replaces the database at `db_path`, which nobody has open, with `copy`. After an error the old
/// one is still in place, unless [`old_database_waits`].
pub async fn replace_database(db_path: &Path, copy: &Path) -> Result<(), CommandError> {
    let replaced = match prepare(copy, &incoming(db_path)).await {
        Ok(()) => swap(db_path).map_err(CommandError::from),
        Err(e) => Err(e),
    };
    let tidied = finish_interrupted_swap(db_path).map_err(CommandError::from);
    replaced.and(tidied)
}
