//! Directory walk: collects supported audio files with their size and modification time.

use crate::LibraryScanner;
use crate::scan_options::is_set;
use domain::paths::{is_download_staging_name, strip_verbatim_prefix};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::{SystemTime, UNIX_EPOCH};
use tracing::warn;
use walkdir::{DirEntry, WalkDir};

const CANCEL_CHECK_EVERY: usize = 64;
const WALK_PROGRESS_EVERY: usize = 200;

/// An audio file found while walking a directory.
pub(crate) struct ScannedFile {
    pub path: PathBuf,
    /// The path the library stores: canonical, without links.
    pub path_str: String,
    pub file_size: i64,
    /// Whole seconds since the Unix epoch, `0` when the time is unknown.
    pub modified_time: i64,
}

impl ScannedFile {
    pub(crate) fn new(
        path: PathBuf,
        path_str: String,
        size: u64,
        modified: std::io::Result<SystemTime>,
    ) -> Self {
        let since_epoch = modified
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok());
        Self {
            path,
            path_str,
            file_size: size as i64,
            modified_time: since_epoch.map_or(0, |time| time.as_secs() as i64),
        }
    }
}

#[derive(Default)]
pub(crate) struct WalkResult {
    /// The walked folder, canonical.
    pub root: PathBuf,
    pub files: Vec<ScannedFile>,
    pub walk_errors: usize,
    /// Files whose metadata could not be read: they still exist, so their tracks are not missing.
    pub unreadable_paths: Vec<String>,
    /// `true` when the walk stopped early due to cooperative cancellation.
    pub cancelled: bool,
}

/// `path` without links, or as it is when it cannot be resolved. Blocking.
pub(crate) fn canonical(path: &Path) -> PathBuf {
    strip_verbatim_prefix(path.canonicalize().unwrap_or_else(|_| path.to_path_buf()))
}

/// Collects the supported audio files in a directory with their size and modification time,
/// checking `cancel` periodically and reporting discovered file counts.
pub(crate) fn walk_audio_files(
    root: &Path,
    cancel: Option<&AtomicBool>,
    on_progress: impl Fn(usize),
) -> WalkResult {
    let mut out = WalkResult {
        root: canonical(root),
        ..WalkResult::default()
    };
    // A download's staging folder holds unfinished files.
    let walk = WalkDir::new(&out.root)
        .follow_links(true)
        .into_iter()
        .filter_entry(|entry| entry.depth() == 0 || !is_download_staging_name(entry.file_name()));
    // Track symlinked ancestor directories on the WalkDir depth-first stack so regular
    // files without symlinked ancestors skip redundant per-file `canonicalize()` syscalls.
    let mut link_depths: Vec<usize> = Vec::new();
    for (visited, entry) in walk.enumerate() {
        if visited.is_multiple_of(CANCEL_CHECK_EVERY) && is_set(cancel) {
            out.cancelled = true;
            break;
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(e) => {
                warn!("Error walking directory {}: {e}", root.display());
                out.walk_errors += 1;
                continue;
            }
        };
        while link_depths
            .last()
            .is_some_and(|depth| entry.depth() <= *depth)
        {
            link_depths.pop();
        }
        if entry.file_type().is_dir() && entry.path_is_symlink() {
            link_depths.push(entry.depth());
        }
        if !entry.file_type().is_file()
            || !LibraryScanner::is_supported_audio_extension(entry.path())
        {
            continue;
        }
        match read_entry(entry, !link_depths.is_empty()) {
            Ok(file) => out.files.push(file),
            Err(path) => out.unreadable_paths.push(path),
        }
        if out.files.len().is_multiple_of(WALK_PROGRESS_EVERY) {
            on_progress(out.files.len());
        }
    }
    on_progress(out.files.len());
    out
}

/// The path that the library stores is the error when the metadata cannot be read.
fn read_entry(entry: DirEntry, is_below_link: bool) -> Result<ScannedFile, String> {
    let stored = if is_below_link || entry.path_is_symlink() {
        canonical(entry.path()).display().to_string()
    } else {
        entry.path().display().to_string()
    };
    match entry.metadata() {
        Ok(metadata) => {
            let modified = metadata.modified();
            Ok(ScannedFile::new(
                entry.into_path(),
                stored,
                metadata.len(),
                modified,
            ))
        }
        Err(e) => {
            warn!("Failed to read metadata of file {stored}: {e:?}");
            Err(stored)
        }
    }
}
