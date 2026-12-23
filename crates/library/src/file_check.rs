//! Whether a stored path is really gone. Deleting a track loses its plays, rating and playlist
//! entries, so anything short of "the file is not there" keeps it.

use crate::LibraryError;
use crate::folders::is_folder_available;
use crate::mounts::AbsentDrives;
use domain::library_dedupe::{MissingKind, classify_missing};
use std::cell::RefCell;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use storage::Database;

/// Classifies stored paths. Each anchor folder is looked at once, so seeing later changes takes
/// a new checker. Blocking.
pub(crate) struct FileChecker<'a> {
    roots: &'a [PathBuf],
    absent: AbsentDrives,
    anchors: RefCell<HashMap<PathBuf, bool>>,
}

impl<'a> FileChecker<'a> {
    pub(crate) fn new(roots: &'a [PathBuf], absent: AbsentDrives) -> Self {
        Self {
            roots,
            absent,
            anchors: RefCell::default(),
        }
    }

    pub(crate) fn classify(&self, path: &Path) -> MissingKind {
        // Single `try_exists` syscall instead of `try_exists()` followed by `exists()`.
        // Only `Ok(false)` means a file is gone. A folder that may not be read, or a network
        // mount that has dropped, says nothing about the files in it.
        let exists = match path.try_exists() {
            Ok(exists) => exists,
            Err(_) if path.is_absolute() => return MissingKind::Unavailable,
            Err(_) => false,
        };
        let kind = classify_missing(path, self.roots, |p| {
            if p == path {
                return exists;
            }
            *self
                .anchors
                .borrow_mut()
                .entry(p.to_path_buf())
                .or_insert_with(|| is_folder_available(p))
        });
        // The library folder is there, but the drive mounted inside it may not be.
        if kind == MissingKind::Missing && self.absent.holds(path) {
            return MissingKind::Unavailable;
        }
        kind
    }
}

/// Looks again at paths found missing earlier, with fresh drive information. By the time
/// anything is deleted the first answer may be minutes old: a drive can have gone since, or a
/// file can be back. Returns one answer per path.
pub(crate) async fn check_again(
    db: &Database,
    roots: &[PathBuf],
    paths: Vec<String>,
) -> Result<Vec<MissingKind>, LibraryError> {
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    let absent = AbsentDrives::find(db, roots).await?;
    let roots = roots.to_vec();
    Ok(tokio::task::spawn_blocking(move || {
        let checker = FileChecker::new(&roots, absent);
        paths
            .iter()
            .map(|path| checker.classify(Path::new(path)))
            .collect()
    })
    .await?)
}
