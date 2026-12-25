//! Puts a finished export in place without ever replacing a file.

use std::ffi::OsString;
use std::fs::OpenOptions;
use std::io;
use std::path::{Path, PathBuf};

/// How many numbered names are tried before giving up.
const MAX_NAMES: u32 = 10_000;

/// `song.opus`, then `song (2).opus`, `song (3).opus`, …
fn numbered(wanted: &Path, number: u32) -> PathBuf {
    if number < 2 {
        return wanted.to_path_buf();
    }
    let mut name = wanted
        .file_stem()
        .map_or_else(OsString::new, OsString::from);
    name.push(format!(" ({number})"));
    if let Some(ext) = wanted.extension() {
        name.push(".");
        name.push(ext);
    }
    wanted.with_file_name(name)
}

/// Creates an empty file under the first free name, so that nothing else can take the name.
pub(super) fn reserve(wanted: &Path) -> io::Result<PathBuf> {
    for number in 1..=MAX_NAMES {
        let path = numbered(wanted, number);
        // `create_new` also refuses a link, even one that points nowhere.
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(_) => return Ok(path),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

/// Moves `finished` to `wanted`, or to the next free numbered name, and returns where it went.
pub(super) fn move_to_free_name(finished: &Path, wanted: &Path) -> io::Result<PathBuf> {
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
