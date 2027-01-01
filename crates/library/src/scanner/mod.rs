//! The incremental scan: reads new and changed files of a folder into the library. What became of
//! vanished files is for the refresh to find out, which looks for their new places first.

mod state;

use crate::cover_finder::find_folder_cover_cached;
use crate::mounts::AbsentDrives;
use crate::respell::adopt_new_spellings;
use crate::scan_options::{ProgressThrottle, ScanOptions};
use crate::tag_reader::read_track_file_cached;
use crate::walk::{ScannedFile, WalkResult, walk_audio_files};
use crate::worker_pool::{SCAN_DB_BATCH_SIZE, run_blocking_worker_pool};
use state::Findings;
pub(crate) use state::ScanState;
use std::fs;
use std::path::{Path, PathBuf};
use storage::{Database, ScanWriteCache, ScannedTrack};
use thiserror::Error;
use tokio::sync::mpsc;
use tracing::{debug, info, warn};

/// App setting: JSON array of the library folders the user scanned (canonical, no nested
/// duplicates).
pub const SETTING_LIBRARY_SCAN_ROOTS: &str = "library.scanRoots";

#[derive(Debug, Error)]
pub enum LibraryError {
    #[error("Database error: {0}")]
    Storage(#[from] storage::StorageError),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("lofty file read error: {0}")]
    Lofty(#[from] lofty::error::FileParseError),
    #[error("Interrupted file read task: {0}")]
    Task(#[from] tokio::task::JoinError),
}

/// Summary of a scan run.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ScanSummary {
    pub total_files_found: usize,
    pub new_or_updated_tracks: usize,
    pub skipped_unchanged: usize,
    /// Tracks and merged copies whose files were renamed in upper or lower case only (Windows).
    pub respelled: usize,
    pub errors: usize,
    /// `true` when the scan stopped early due to cooperative cancellation.
    pub cancelled: bool,
}

impl ScanSummary {
    pub(crate) fn add(&mut self, other: &ScanSummary) {
        self.total_files_found += other.total_files_found;
        self.new_or_updated_tracks += other.new_or_updated_tracks;
        self.skipped_unchanged += other.skipped_unchanged;
        self.respelled += other.respelled;
        self.errors += other.errors;
        self.cancelled |= other.cancelled;
    }
}

/// Walks a folder, and remembers which drives are mounted in it: their songs are not missing when
/// a later check finds them unplugged.
async fn walk(
    root: &Path,
    db: &Database,
    options: &ScanOptions,
) -> Result<WalkResult, LibraryError> {
    let (root, options) = (root.to_path_buf(), options.clone());
    let walk = tokio::task::spawn_blocking(move || {
        walk_audio_files(&root, options.cancel.as_deref(), |found| {
            if let Some(report) = &options.on_walk_progress {
                report(found);
            }
        })
    })
    .await?;
    if !walk.cancelled {
        AbsentDrives::find(db, std::slice::from_ref(&walk.root)).await?;
    }
    Ok(walk)
}

#[derive(Clone)]
pub struct LibraryScanner {
    cache_dir: PathBuf,
}

impl LibraryScanner {
    pub fn new(cache_dir: impl AsRef<Path>) -> Self {
        let cache_dir = cache_dir.as_ref().to_path_buf();
        let _ = fs::create_dir_all(cache_dir.join("covers"));
        Self { cache_dir }
    }

    /// Checks whether the file extension denotes a supported audio format.
    pub fn is_supported_audio_extension(path: &Path) -> bool {
        domain::paths::has_allowed_extension(path, domain::paths::AUDIO_EXTENSIONS)
    }

    /// Runs a recursive scan of `root`. Marks the files it sees in `state`.
    pub(crate) async fn scan_folder(
        &self,
        root: &Path,
        db: &Database,
        state: &mut ScanState,
        options: &ScanOptions,
    ) -> Result<ScanSummary, LibraryError> {
        info!(
            "Starting scan (force: {}): {}",
            options.force,
            root.display()
        );
        let walk = walk(root, db, options).await?;
        let total = walk.files.len() + walk.unreadable_paths.len();
        let mut summary = ScanSummary {
            total_files_found: total,
            errors: walk.unreadable_paths.len() + walk.walk_errors,
            cancelled: walk.cancelled,
            ..ScanSummary::default()
        };
        if walk.cancelled {
            return Ok(summary);
        }

        let respelled = adopt_new_spellings(
            db,
            &walk.files,
            state.known.iter().map(|(path, e)| (path.as_str(), e.id)),
            state.aliases.keys().map(String::as_str),
        )
        .await?;
        summary.respelled = respelled.len();
        state.respell(respelled);

        state.mark_seen(&walk.unreadable_paths);
        let found = walk.files.len();
        let Findings {
            to_parse,
            cover_folders,
        } = state.take_stock(walk.files, options.force);
        summary.skipped_unchanged = found - to_parse.len();
        let mut progress = ProgressThrottle::new(options.progress.clone(), total);
        progress.advance(total - to_parse.len(), true);

        if !options.is_cancelled() {
            self.recover_covers(db, state, cover_folders, &walk.root)
                .await?;
        }
        let saved = self
            .parse_and_save(db, state, to_parse, Some(walk.root), &mut progress, options)
            .await?;
        summary.add(&saved);
        summary.cancelled = options.is_cancelled();
        info!("Scan finished: {summary:?}");
        Ok(summary)
    }

    /// Looks for the covers of albums without one in `folders` and above them, up to `root`.
    async fn recover_covers(
        &self,
        db: &Database,
        state: &mut ScanState,
        folders: Vec<(i64, PathBuf)>,
        root: &Path,
    ) -> Result<(), LibraryError> {
        if folders.is_empty() {
            return Ok(());
        }
        let (ctx, root) = (state.context.clone(), root.to_path_buf());
        let mut found: Vec<(i64, String)> = tokio::task::spawn_blocking(move || {
            let cover_in = |dir: &Path| find_folder_cover_cached(&ctx, dir, Some(&root));
            folders
                .iter()
                .filter_map(|(album_id, dir)| {
                    Some((*album_id, cover_in(dir)?.display().to_string()))
                })
                .collect()
        })
        .await?;
        // The first folder with a cover wins.
        found.retain(|(album_id, _)| state.recovered_albums.insert(*album_id));
        if let Err(e) = db.update_album_covers(&found).await {
            warn!("Could not save the covers found in album folders: {e}");
            for (album_id, _) in &found {
                state.recovered_albums.remove(album_id);
            }
        }
        Ok(())
    }

    /// Reads tags on the dedicated low-priority pool and writes them in batches. The summary says
    /// only how many tracks were written and how many files could not be read.
    pub(crate) async fn parse_and_save(
        &self,
        db: &Database,
        state: &ScanState,
        files: Vec<ScannedFile>,
        root: Option<PathBuf>,
        progress: &mut ProgressThrottle,
        options: &ScanOptions,
    ) -> Result<ScanSummary, LibraryError> {
        let (tx, mut rx) = mpsc::channel(SCAN_DB_BATCH_SIZE * 2);
        let (cache_dir, ctx) = (self.cache_dir.clone(), state.context.clone());
        let read = move |file: ScannedFile| {
            let parsed = read_track_file_cached(&cache_dir, &file, root.as_deref(), &ctx);
            match &parsed {
                Ok(_) => debug!("Indexed: {}", file.path.display()),
                Err(e) => warn!("Failed to read tags from {}: {e:?}", file.path.display()),
            }
            // Outer: there is an answer for every file. Inner: whether it could be read.
            Some(parsed.ok())
        };
        let producer = run_blocking_worker_pool(files, read, tx, options.cancel.clone());

        // Owns the receiver so that a failed write drops it, which unblocks the tag readers.
        let writer = async move {
            let mut cache = ScanWriteCache::default();
            let mut batch: Vec<ScannedTrack> = Vec::with_capacity(SCAN_DB_BATCH_SIZE);
            let mut saved = ScanSummary::default();
            while let Some(parsed) = rx.recv().await {
                match parsed {
                    Some(track) => batch.push(track),
                    None => saved.errors += 1,
                }
                let is_full = batch.len() >= SCAN_DB_BATCH_SIZE;
                if is_full {
                    saved.new_or_updated_tracks +=
                        db.save_scanned_tracks(&batch, &mut cache).await?.len();
                    batch.clear();
                    tokio::task::yield_now().await;
                }
                progress.advance(1, is_full);
            }
            if !batch.is_empty() {
                saved.new_or_updated_tracks +=
                    db.save_scanned_tracks(&batch, &mut cache).await?.len();
            }
            progress.advance(0, true);
            Ok(saved)
        };
        tokio::join!(producer, writer).1
    }
}
