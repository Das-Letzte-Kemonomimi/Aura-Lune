//! Puts a finished export in place. A file is only replaced with consent.

use domain::paths::numbered_path;
use std::fs::OpenOptions;
use std::io;
use std::path::{Path, PathBuf};

/// How many numbered names are tried before giving up.
const MAX_NAMES: u32 = 10_000;

/// Creates an empty file under the first free name (`song.opus`, then `song (2).opus`, …), so that
/// nothing else can take the name.
pub(super) fn reserve(wanted: &Path) -> io::Result<PathBuf> {
    let numbered = (2..=MAX_NAMES).map(|number| numbered_path(wanted, number));
    for path in std::iter::once(wanted.to_path_buf()).chain(numbered) {
        // `create_new` also refuses a link, even one that points nowhere.
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(_) => return Ok(path),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

/// Moves `finished` to `wanted` and returns where it went: if there is a file that `may_replace`
/// does not give up, that is the next free numbered name.
pub(super) fn move_into_place(
    finished: &Path,
    wanted: &Path,
    may_replace: impl FnOnce() -> bool,
) -> io::Result<PathBuf> {
    if std::fs::symlink_metadata(wanted).is_ok() && may_replace() {
        std::fs::rename(finished, wanted)?;
        return Ok(wanted.to_path_buf());
    }
    let target = reserve(wanted)?;
    if let Err(e) = std::fs::rename(finished, &target) {
        // Only the empty file made above: a network drive can report an error after the move.
        if std::fs::metadata(&target).is_ok_and(|meta| meta.len() == 0) {
            let _ = std::fs::remove_file(&target);
        }
        return Err(e);
    }
    Ok(target)
}
