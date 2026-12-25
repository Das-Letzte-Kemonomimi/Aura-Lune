//! The private folder inside the destination that a job's yt-dlp writes into. yt-dlp never works
//! beside the user's files: the app moves finished songs out itself (see `place`).

use super::import::staged_file;
use super::is_expected_output;
use domain::paths::DOWNLOAD_STAGING_PREFIX;
use std::collections::HashSet;
use std::fs::File;
use std::hash::BuildHasher;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tracing::{info, warn};

/// Held locked while the run is alive. Not a process id: Flatpak reuses small ones.
const LOCK_FILE: &str = "auralune.lock";

/// The covers yt-dlp leaves beside a song.
const COVER_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp"];

/// How old an unlocked staging folder must be before another job removes it.
const ABANDONED_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

pub(super) struct Staging {
    root: PathBuf,
    lock: File,
}

/// A name part nobody else is likely to pick.
pub(super) fn random_id() -> u64 {
    std::hash::RandomState::new().hash_one(std::process::id())
}

impl Staging {
    /// Blocking.
    pub(super) fn create(dest_dir: &Path, job_id: &str) -> io::Result<Self> {
        std::fs::create_dir_all(dest_dir)?;
        let root = dest_dir.join(format!(
            "{DOWNLOAD_STAGING_PREFIX}{:016x}-{job_id}",
            random_id()
        ));
        std::fs::create_dir(&root)?;
        let lock = File::options()
            .read(true)
            .write(true)
            .create_new(true)
            .open(root.join(LOCK_FILE))
            .inspect_err(|_| {
                let _ = std::fs::remove_dir(&root);
            })?;
        // Some network drives cannot lock. Nobody can take the lock there either, so the folder
        // is then never taken for an abandoned one.
        if let Err(e) = lock.try_lock() {
            warn!("Cannot lock {}: {e}", root.display());
        }
        Ok(Self { root, lock })
    }

    /// A new empty folder for one run of yt-dlp, so that it never finds what an earlier run left
    /// and calls a broken file "already downloaded". Blocking.
    pub(super) fn attempt_dir(&self, attempt: u32) -> io::Result<PathBuf> {
        let dir = self.root.join(attempt.to_string());
        std::fs::create_dir(&dir)?;
        Ok(domain::paths::strip_verbatim_prefix(dir.canonicalize()?))
    }

    /// Removes the folder with everything that was not moved out of it. Blocking.
    pub(super) fn remove(self) {
        // Windows does not remove a folder while a file in it is open.
        drop(self.lock);
        if let Err(e) = std::fs::remove_dir_all(&self.root) {
            warn!("Failed to remove {}: {e}", self.root.display());
        }
    }

    /// Removing it keeps the folder for good: without it no later job takes the folder for an
    /// abandoned one.
    pub(super) fn lock_file(&self) -> PathBuf {
        self.root.join(LOCK_FILE)
    }
}

/// Whether `name` is exactly what [`Staging::create`] makes.
fn is_staging_folder_name(name: &str) -> bool {
    name.strip_prefix(DOWNLOAD_STAGING_PREFIX)
        .and_then(|rest| rest.split_once('-'))
        .is_some_and(|(id, _)| id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Removes the staging folders directly in `dest_dir` that a crashed run left: nobody holds their
/// lock and they are a day old. Blocking.
pub(super) fn remove_abandoned(dest_dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dest_dir) else {
        return;
    };
    for entry in entries.flatten() {
        // The type of the entry itself: a link is never followed.
        let is_dir = entry.file_type().is_ok_and(|kind| kind.is_dir());
        if !is_dir || !is_staging_folder_name(&entry.file_name().to_string_lossy()) {
            continue;
        }
        let root = entry.path();
        if !is_abandoned(&root) {
            continue;
        }
        info!("Removing an abandoned download folder: {}", root.display());
        if let Err(e) = std::fs::remove_dir_all(&root) {
            warn!("Failed to remove {}: {e}", root.display());
        }
    }
}

fn is_abandoned(root: &Path) -> bool {
    let Ok(lock) = File::options()
        .read(true)
        .write(true)
        .open(root.join(LOCK_FILE))
    else {
        return false;
    };
    if lock.try_lock().is_err() {
        return false;
    }
    let modified = |meta: io::Result<std::fs::Metadata>| meta.and_then(|m| m.modified()).ok();
    let newest = modified(lock.metadata()).max(modified(std::fs::metadata(root)));
    newest
        .and_then(|time| SystemTime::now().duration_since(time).ok())
        .is_some_and(|age| age > ABANDONED_AFTER)
}

/// Whether `file` is the whole song. yt-dlp removes the source once it has converted it, and ffmpeg
/// writes straight to the final name: it survives a killed yt-dlp and leaves both behind. Tags are
/// written through a `name.temp.ext` copy, and `name.orig.ext` is a source set aside.
fn is_alone(file: &Path) -> bool {
    let (Some(parent), Some(name), Some(stem)) =
        (file.parent(), file.file_name(), file.file_stem())
    else {
        return false;
    };
    let stem = stem.to_string_lossy();
    if stem.ends_with(".temp") || stem.ends_with(".orig") {
        return false;
    }
    let prefix = format!("{stem}.");
    let Ok(entries) = std::fs::read_dir(parent) else {
        return false;
    };
    !entries.flatten().any(|entry| {
        let other = entry.file_name();
        other != name
            && other.to_string_lossy().starts_with(&prefix)
            && !domain::paths::has_allowed_extension(&entry.path(), COVER_EXTENSIONS)
    })
}

/// The finished songs of an attempt that no `DONE` line named: `reported` holds what one did name.
/// Blocking.
pub(super) fn unreported_songs(
    attempt_dir: &Path,
    audio_fmt: &str,
    reported: &HashSet<PathBuf>,
) -> Vec<PathBuf> {
    walkdir::WalkDir::new(attempt_dir)
        .sort_by_file_name()
        .into_iter()
        .flatten()
        .filter(|entry| entry.file_type().is_file())
        .map(walkdir::DirEntry::into_path)
        .filter(|file| {
            staged_file(attempt_dir, file)
                .is_some_and(|staged| !reported.contains(&staged.video_folder))
                && is_expected_output(audio_fmt, file)
                && is_alone(file)
        })
        .collect()
}

#[cfg(test)]
#[path = "staging_test.rs"]
mod tests;
