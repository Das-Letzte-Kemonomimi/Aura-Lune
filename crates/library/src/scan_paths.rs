//! Scanning an explicit list of files and folders (drag and drop, the file picker, URL imports).

use crate::respell::adopt_new_spellings;
use crate::scan_options::{ProgressThrottle, ScanOptions};
use crate::walk::{ScannedFile, unix_seconds};
use crate::{LibraryError, LibraryScanner, ScanSummary};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use storage::Database;
use tracing::warn;

/// The given paths, sorted out by what they are.
#[derive(Default)]
struct PathKinds {
    dirs: Vec<PathBuf>,
    files: Vec<ScannedFile>,
    /// Audio files whose size and modification time could not be read.
    unreadable: usize,
}

/// Looks at every path until `cancel` is set. Blocking.
fn sort_out(paths: Vec<PathBuf>, cancel: Option<&AtomicBool>) -> PathKinds {
    let mut kinds = PathKinds::default();
    for path in paths {
        if cancel.is_some_and(|c| c.load(Ordering::Acquire)) {
            break;
        }
        if path.is_dir() {
            kinds.dirs.push(path);
            continue;
        }
        if !path.is_file() || !LibraryScanner::is_supported_audio_extension(&path) {
            continue;
        }
        let metadata = match fs::metadata(&path) {
            Ok(metadata) => metadata,
            Err(e) => {
                warn!("Failed to read metadata of file {}: {e:?}", path.display());
                kinds.unreadable += 1;
                continue;
            }
        };
        let canonical = path
            .canonicalize()
            .map(domain::paths::strip_verbatim_prefix)
            .unwrap_or_else(|_| path.clone());
        kinds.files.push(ScannedFile {
            path_str: canonical.display().to_string(),
            path,
            file_size: metadata.len() as i64,
            modified_time: unix_seconds(metadata.modified()),
        });
    }
    kinds
}

impl LibraryScanner {
    /// Scans a list of paths (files and/or directories), e.g. from drag and drop or the file picker.
    pub async fn scan_paths(
        &self,
        paths: &[impl AsRef<Path>],
        db: &Database,
    ) -> Result<ScanSummary, LibraryError> {
        self.scan_paths_with_options(paths, db, &ScanOptions::default())
            .await
    }

    /// [`Self::scan_paths`] with explicit [`ScanOptions`] (applied to the directories).
    pub async fn scan_paths_with_options(
        &self,
        paths: &[impl AsRef<Path>],
        db: &Database,
        options: &ScanOptions,
    ) -> Result<ScanSummary, LibraryError> {
        let paths: Vec<PathBuf> = paths.iter().map(|p| p.as_ref().to_path_buf()).collect();
        let cancel = options.cancel.clone();
        let PathKinds {
            dirs,
            mut files,
            unreadable,
        } = tokio::task::spawn_blocking(move || sort_out(paths, cancel.as_deref())).await?;
        let mut summary = ScanSummary {
            total_files_found: files.len() + unreadable,
            errors: unreadable,
            ..ScanSummary::default()
        };
        let mut state = if dirs.is_empty() {
            Self::load_file_scan_state(db).await
        } else {
            Self::load_scan_state(db).await
        };
        for dir in &dirs {
            if options.is_cancelled() {
                break;
            }
            let scanned = self
                .scan_directory_with_state(dir, db, &mut state, options)
                .await?;
            summary.add(&scanned);
        }

        if cfg!(windows) && !files.is_empty() && !options.is_cancelled() {
            // Read again: the folders above may have added tracks.
            let known = db.track_scan_index().await?;
            let aliases = db.list_track_aliases().await?;
            let respelled = adopt_new_spellings(
                db,
                &files,
                known.iter().map(|(path, e)| (path.as_str(), e.id)),
                aliases.iter().map(|(path, _)| path.as_str()),
            )
            .await?;
            summary.respelled += respelled.len();
        }

        // A merged duplicate copy is never added back as its own track.
        let paths: Vec<&str> = files.iter().map(|file| file.path_str.as_str()).collect();
        let aliases = db.aliases_among(&paths).await?;
        let given = files.len();
        files.retain(|file| !aliases.contains(&file.path_str));
        summary.skipped_unchanged += given - files.len();
        if !files.is_empty() && !options.is_cancelled() {
            // Individual dropped/picked files are always re-indexed so tag updates on
            // disk take effect even when file size and 1-second mtime match.
            let mut progress = ProgressThrottle::new(options.progress.clone(), files.len());
            let (indexed, errors, _) = self
                .parse_and_save(
                    db,
                    &mut state,
                    files,
                    None,
                    &mut progress,
                    options.cancel.clone(),
                )
                .await?;
            progress.advance(0, true);
            summary.new_or_updated_tracks += indexed;
            summary.errors += errors;
        }
        summary.cancelled |= options.is_cancelled();
        Ok(summary)
    }
}
