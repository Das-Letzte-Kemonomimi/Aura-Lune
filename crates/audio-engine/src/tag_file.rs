//! Opening a song's tags, and saving them without ever leaving the user's only copy half written.

use crate::TagError;
use lofty::config::WriteOptions;
use lofty::error::FileEncodingError;
use lofty::file::{AudioFile, TaggedFile, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::Tag;
use std::fs::{self, File, Metadata};
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Debug, thiserror::Error)]
enum TagSaveError {
    #[error(transparent)]
    Io(#[from] io::Error),
    #[error(transparent)]
    Encoding(#[from] FileEncodingError),
}

/// Reads the tags of the song at `path`.
pub(crate) fn open(path: &Path) -> Result<TaggedFile, TagError> {
    Probe::open(path)
        .map_err(|e| TagError::Open {
            path: path.display().to_string(),
            message: e.to_string(),
        })?
        .read()
        .map_err(|e| TagError::Read(e.to_string()))
}

/// The tag that the library reads: the one usual for the format, else whatever the file has.
pub(crate) fn main_tag(file: &TaggedFile) -> Option<&Tag> {
    file.primary_tag().or_else(|| file.first_tag())
}

/// A copy of a song beside it, removed unless it took the song's place.
struct StagedCopy {
    path: PathBuf,
    placed: bool,
}

impl Drop for StagedCopy {
    fn drop(&mut self) {
        if !self.placed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

/// Writes the tags of `tagged` to the song at `path`.
///
/// For several formats `lofty` empties the file and writes it again, so a crash or a full disk in
/// between would destroy the song. The tags therefore go to a copy, which then replaces the song in
/// one step. Where a new file cannot stand in for the old one (see [`stage`]), the song itself is
/// written.
pub(crate) fn save_tags(tagged: &TaggedFile, path: &Path) -> Result<(), TagError> {
    write(tagged, path).map_err(|e| TagError::Write {
        path: path.display().to_string(),
        message: e.to_string(),
    })
}

fn write(tagged: &TaggedFile, path: &Path) -> Result<(), TagSaveError> {
    // The file behind a link is replaced, not the link.
    let song = path.canonicalize()?;
    let Some(mut staged) = stage(&song)? else {
        tagged.save_to_path(&song, WriteOptions::default())?;
        return Ok(());
    };
    tagged.save_to_path(&staged.path, WriteOptions::default())?;
    // Windows flushes only through a handle that may write.
    File::options().write(true).open(&staged.path)?.sync_all()?;
    fs::rename(&staged.path, &song)?;
    staged.placed = true;
    Ok(())
}

/// Copies `song` to a new file in its folder. `None` when replacing the song would lose something:
/// its other hard links, its owner or its extended attributes; or when the folder takes no files.
fn stage(song: &Path) -> io::Result<Option<StagedCopy>> {
    static SEQUENCE: AtomicU64 = AtomicU64::new(1);

    let metadata = fs::metadata(song)?;
    if has_other_links(&metadata) {
        return Ok(None);
    }
    let sequence = SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let name = domain::paths::tag_staging_name(std::process::id(), sequence);
    let staged = StagedCopy {
        path: song.with_file_name(name),
        placed: false,
    };
    match fs::copy(song, &staged.path) {
        Ok(_) => {}
        Err(e) => match e.kind() {
            ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => return Ok(None),
            // A full disk above all: writing the song itself could then destroy it.
            _ => return Err(e),
        },
    }
    Ok(take_over_identity(song, &metadata, &staged.path).then_some(staged))
}

#[cfg(unix)]
fn has_other_links(metadata: &Metadata) -> bool {
    std::os::unix::fs::MetadataExt::nlink(metadata) > 1
}

#[cfg(not(unix))]
fn has_other_links(_metadata: &Metadata) -> bool {
    false
}

/// Gives the copy the owner and the extended attributes of the song (star ratings of some file
/// managers, access lists). Whether that worked; `fs::copy` has already copied the permissions.
#[cfg(unix)]
fn take_over_identity(song: &Path, metadata: &Metadata, copy: &Path) -> bool {
    use std::os::unix::fs::{MetadataExt, chown};

    let same_owner = fs::metadata(copy)
        .is_ok_and(|new| (new.uid(), new.gid()) == (metadata.uid(), metadata.gid()));
    if !same_owner && chown(copy, Some(metadata.uid()), Some(metadata.gid())).is_err() {
        return false;
    }
    // A file system without attributes reports an error, and then there are none to copy.
    let Ok(names) = xattr::list(song) else {
        return true;
    };
    names.into_iter().all(|name| match xattr::get(song, &name) {
        Ok(Some(value)) => {
            xattr::get(copy, &name).is_ok_and(|now| now.as_ref() == Some(&value))
                || xattr::set(copy, &name, &value).is_ok()
        }
        Ok(None) => true,
        Err(_) => false,
    })
}

#[cfg(not(unix))]
fn take_over_identity(_song: &Path, _metadata: &Metadata, _copy: &Path) -> bool {
    true
}
