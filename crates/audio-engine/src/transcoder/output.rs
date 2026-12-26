//! Puts a finished export in place. A file is only replaced with consent.

use domain::paths::numbered_path;
use std::fs::OpenOptions;
use std::io;
use std::path::{Path, PathBuf};

/// What to do when a finished export finds a file under its name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WhenTaken {
    Replace,
    /// Keep the file and save the export as `<name> (2)`, `<name> (3)`, …
    AddNumber,
    /// Keep the file and give up, where no other name can be used.
    Fail,
}

/// How many numbered names are tried before giving up.
const MAX_NAMES: u32 = 10_000;

/// Creates an empty file at `path`, which fails if anything is there, also a link that points nowhere.
fn claim(path: &Path) -> io::Result<()> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map(drop)
}

/// Creates an empty file under the first free name (`song.opus`, then `song (2).opus`, …), so that
/// nothing else can take the name.
pub(super) fn reserve(wanted: &Path) -> io::Result<PathBuf> {
    let numbered = (2..=MAX_NAMES).map(|number| numbered_path(wanted, number));
    for path in std::iter::once(wanted.to_path_buf()).chain(numbered) {
        match claim(&path) {
            Ok(()) => return Ok(path),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

/// Moves `finished` to `wanted` and returns where it went. `when_taken` is asked only if there is a
/// file already.
pub(super) fn move_into_place(
    finished: &Path,
    wanted: &Path,
    when_taken: impl FnOnce() -> WhenTaken,
) -> io::Result<PathBuf> {
    let target = match claim(wanted) {
        Ok(()) => wanted.to_path_buf(),
        Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e),
        Err(_) => match when_taken() {
            WhenTaken::Replace => {
                std::fs::rename(finished, wanted)?;
                return Ok(wanted.to_path_buf());
            }
            WhenTaken::AddNumber => reserve(wanted)?,
            WhenTaken::Fail => {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "The target file has to be kept, and no other name can be used there",
                ));
            }
        },
    };
    if let Err(e) = std::fs::rename(finished, &target) {
        // Only the empty file made above: a network drive can report an error after the move.
        if std::fs::metadata(&target).is_ok_and(|meta| meta.len() == 0) {
            let _ = std::fs::remove_file(&target);
        }
        return Err(e);
    }
    Ok(target)
}
