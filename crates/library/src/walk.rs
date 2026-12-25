//! Directory walk: collects supported audio files with their size and modification time.

use crate::LibraryScanner;
use crate::folders::is_folder_available;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tracing::warn;
use walkdir::WalkDir;

const CANCEL_CHECK_EVERY: usize = 64;
const WALK_PROGRESS_EVERY: usize = 200;

/// An audio file found while walking a directory.
pub(crate) struct ScannedFile {
    pub path: PathBuf,
    pub path_str: String,
    pub file_size: i64,
    pub modified_time: i64,
}

#[derive(Default)]
pub(crate) struct WalkResult {
    pub root_canon: PathBuf,
    pub root_str: String,
    /// `false` also for an empty directory, which is what an unmounted drive leaves behind:
    /// nothing under such a root may be removed as stale.
    pub root_is_dir: bool,
    pub files: Vec<ScannedFile>,
    pub walk_errors: usize,
    /// Files whose metadata could not be read: they still exist, so they must not
    /// be removed from the database as stale.
    pub unreadable_paths: Vec<String>,
    /// `true` when the walk stopped early due to cooperative cancellation.
    pub cancelled: bool,
}

/// Whole seconds since the Unix epoch, `0` when the time is unknown.
pub(crate) fn unix_seconds(time: std::io::Result<SystemTime>) -> i64 {
    time.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Collects the supported audio files in a directory with their size and modification time,
/// checking `cancel` periodically and reporting discovered file counts.
pub(crate) fn walk_audio_files_with_cancel(
    root: &Path,
    cancel: Option<&AtomicBool>,
    on_progress: Option<&(dyn Fn(usize) + Send + Sync)>,
) -> WalkResult {
    let root_is_dir = is_folder_available(root);
    let root_canon = domain::paths::strip_verbatim_prefix(
        root.canonicalize().unwrap_or_else(|_| root.to_path_buf()),
    );
    let root_str = root_canon.display().to_string();
    let mut out = WalkResult {
        root_canon: root_canon.clone(),
        root_str,
        root_is_dir,
        ..WalkResult::default()
    };

    // Track symlinked ancestor directories on the WalkDir depth-first stack so regular
    // files without symlinked ancestors skip redundant per-file `canonicalize()` syscalls.
    let mut symlink_dirs: Vec<usize> = Vec::new();
    let mut visited_entries: usize = 0;
    // A download's staging folder holds unfinished files.
    let walk = WalkDir::new(&root_canon)
        .follow_links(true)
        .into_iter()
        .filter_entry(|entry| {
            entry.depth() == 0 || !domain::paths::is_download_staging_name(entry.file_name())
        });
    for entry in walk {
        visited_entries += 1;
        if visited_entries.is_multiple_of(CANCEL_CHECK_EVERY)
            && cancel.is_some_and(|c| c.load(Ordering::Acquire))
        {
            out.cancelled = true;
            break;
        }
        let entry = match entry {
            Ok(e) => e,
            Err(e) => {
                warn!("Error walking directory {}: {}", root.display(), e);
                out.walk_errors += 1;
                continue;
            }
        };
        while let Some(&depth) = symlink_dirs.last() {
            if entry.depth() <= depth {
                symlink_dirs.pop();
            } else {
                break;
            }
        }
        let ft = entry.file_type();
        if ft.is_dir() {
            if entry.path_is_symlink() {
                symlink_dirs.push(entry.depth());
            }
            continue;
        }
        let path = entry.path();
        if !ft.is_file() || !LibraryScanner::is_supported_audio_extension(path) {
            continue;
        }
        let path_str = if entry.path_is_symlink() || !symlink_dirs.is_empty() {
            match path.canonicalize() {
                Ok(p) => domain::paths::strip_verbatim_prefix(p)
                    .display()
                    .to_string(),
                Err(_) => path.display().to_string(),
            }
        } else {
            path.display().to_string()
        };
        let metadata = match entry.metadata() {
            Ok(m) => m,
            Err(e) => {
                warn!(
                    "Failed to read metadata of file {}: {:?}",
                    path.display(),
                    e
                );
                out.unreadable_paths.push(path_str);
                continue;
            }
        };
        let modified_time = unix_seconds(metadata.modified());
        out.files.push(ScannedFile {
            path: path.to_path_buf(),
            path_str,
            file_size: metadata.len() as i64,
            modified_time,
        });
        if out.files.len().is_multiple_of(WALK_PROGRESS_EVERY)
            && let Some(cb) = on_progress
        {
            cb(out.files.len());
        }
    }
    if let Some(cb) = on_progress {
        cb(out.files.len());
    }
    out
}
