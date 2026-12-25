mod save;
mod types;

use crate::cover_finder::{ScanContext, find_folder_cover_cached};
use crate::mounts::AbsentDrives;
use crate::respell::{Respelling, adopt_new_spellings};
use crate::scan_options::{ProgressThrottle, ScanOptions};
use crate::tag_reader::read_track_file_cached;
use crate::walk::{ScannedFile, WalkResult, walk_audio_files_with_cancel};
use crate::worker_pool::{SCAN_DB_BATCH_SIZE, run_blocking_worker_pool_with_cancel};
pub use save::SETTING_LIBRARY_SCAN_ROOTS;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use storage::{CURRENT_TAG_VERSION, Database, ScanWriteCache, ScannedTrack, TrackScanEntry};
use thiserror::Error;
use tokio::sync::mpsc;
use tracing::{debug, info, warn};
pub(crate) use types::ScanState;
pub use types::{LibraryError, ScanSummary};

#[derive(Clone)]
pub struct LibraryScanner {
    pub(crate) cache_dir: PathBuf,
}

impl LibraryScanner {
    pub fn new(cache_dir: impl AsRef<Path>) -> Self {
        let covers_dir = cache_dir.as_ref().join("covers");
        let _ = fs::create_dir_all(&covers_dir);
        Self {
            cache_dir: cache_dir.as_ref().to_path_buf(),
        }
    }

    /// Checks whether the file extension denotes a supported audio format.
    pub fn is_supported_audio_extension(path: &Path) -> bool {
        domain::paths::has_allowed_extension(path, domain::paths::AUDIO_EXTENSIONS)
    }

    /// Runs a recursive, incremental scan of the given directory.
    pub async fn scan_directory(
        &self,
        dir: impl AsRef<Path>,
        db: &Database,
    ) -> Result<ScanSummary, LibraryError> {
        self.scan_directory_with_options(dir, db, &ScanOptions::default())
            .await
    }

    /// Recursive scan of `dir` with explicit [`ScanOptions`].
    pub async fn scan_directory_with_options(
        &self,
        dir: impl AsRef<Path>,
        db: &Database,
        options: &ScanOptions,
    ) -> Result<ScanSummary, LibraryError> {
        let mut state = Self::load_scan_state(db).await;
        self.scan_directory_with_state(dir.as_ref(), db, &mut state, options)
            .await
    }

    /// The state for reading single files, which needs to know only which albums have a cover.
    pub(crate) async fn load_file_scan_state(db: &Database) -> ScanState {
        ScanState {
            known: HashMap::new(),
            aliases: HashMap::new(),
            missing_covers: HashMap::new(),
            recovered_albums: HashSet::new(),
            checked_cover_dirs: HashSet::new(),
            context: Arc::new(ScanContext::from_cover_map(
                db.album_cover_status_map().await.unwrap_or_default(),
            )),
        }
    }

    pub(crate) async fn load_scan_state(db: &Database) -> ScanState {
        let (known, aliases, missing_covers, album_has_cover) = tokio::join!(
            db.track_scan_index(),
            db.list_track_aliases(),
            db.track_album_ids_without_cover(),
            db.album_cover_status_map(),
        );
        ScanState {
            known: known.unwrap_or_default(),
            aliases: aliases.unwrap_or_default().into_iter().collect(),
            missing_covers: missing_covers.unwrap_or_default(),
            recovered_albums: HashSet::new(),
            checked_cover_dirs: HashSet::new(),
            context: Arc::new(ScanContext::from_cover_map(
                album_has_cover.unwrap_or_default(),
            )),
        }
    }

    pub(crate) async fn scan_directory_with_state(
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

        let mut summary = ScanSummary::default();

        // Walking the directory, canonicalize and stat are blocking, so they run off the Tokio threads.
        let walk_root = root.to_path_buf();
        let walk_cancel = options.cancel.clone();
        let walk_progress = options.on_walk_progress.clone();
        let walk = tokio::task::spawn_blocking(move || {
            walk_audio_files_with_cancel(
                &walk_root,
                walk_cancel.as_deref(),
                walk_progress.as_deref(),
            )
        })
        .await?;
        if walk.cancelled {
            summary.cancelled = true;
            summary.total_files_found = walk.files.len() + walk.unreadable_paths.len();
            summary.errors = walk.unreadable_paths.len() + walk.walk_errors;
            info!("Scan cancelled during walk: {}", root.display());
            return Ok(summary);
        }
        let absent = AbsentDrives::find(db, std::slice::from_ref(&walk.root_canon)).await?;
        summary.total_files_found += walk.unreadable_paths.len();
        summary.errors += walk.unreadable_paths.len() + walk.walk_errors;

        let respelled = adopt_new_spellings(
            db,
            &walk.files,
            state.known.iter().map(|(path, e)| (path.as_str(), e.id)),
            state.aliases.keys().map(String::as_str),
        )
        .await?;
        summary.respelled = respelled.len();
        state.respell(respelled);

        for u_path in &walk.unreadable_paths {
            if let Some(entry) = state.known.get_mut(u_path) {
                entry.visited = true;
            }
        }

        let mut progress = ProgressThrottle::new(
            options.progress.clone(),
            walk.files.len() + walk.unreadable_paths.len(),
        );
        let mut to_parse = Vec::new();
        let mut cover_recovery_candidates: Vec<(i64, PathBuf)> = Vec::new();
        // Aliases found on disk, by the track they resolve to.
        let mut seen_aliases: HashMap<i64, String> = HashMap::new();

        for file in &walk.files {
            summary.total_files_found += 1;
            // A merged duplicate copy: never parsed or added back as its own track.
            if let Some(&track_id) = state.aliases.get(&file.path_str) {
                summary.skipped_unchanged += 1;
                seen_aliases
                    .entry(track_id)
                    .or_insert_with(|| file.path_str.clone());
                continue;
            }
            let Some(entry) = state.known.get_mut(&file.path_str) else {
                continue;
            };
            entry.visited = true;
            let unchanged = entry.file_size == file.file_size
                && entry.modified_time == file.modified_time
                && entry.tag_version >= CURRENT_TAG_VERSION;
            if options.force || !unchanged {
                continue;
            }
            summary.skipped_unchanged += 1;
            if let (Some(&album_id), Some(parent)) =
                (state.missing_covers.get(&file.path_str), file.path.parent())
                && !state.recovered_albums.contains(&album_id)
                && state
                    .checked_cover_dirs
                    .insert((album_id, parent.to_path_buf()))
            {
                cover_recovery_candidates.push((album_id, parent.to_path_buf()));
            }
        }
        let skipped = summary.skipped_unchanged;
        let WalkResult {
            root_canon,
            root_str,
            root_is_dir,
            files,
            walk_errors,
            unreadable_paths,
            cancelled: _,
        } = walk;
        to_parse.extend(files.into_iter().filter(|file| {
            !state.aliases.contains_key(&file.path_str) && Self::needs_parse(state, file, options)
        }));
        progress.advance(skipped + unreadable_paths.len(), true);

        if !cover_recovery_candidates.is_empty()
            && !options
                .cancel
                .as_ref()
                .is_some_and(|c| c.load(Ordering::Acquire))
        {
            self.recover_covers(db, state, cover_recovery_candidates, &root_canon)
                .await?;
        }

        if !to_parse.is_empty() {
            let (indexed, parse_errors, cancelled) = self
                .parse_and_save(
                    db,
                    state,
                    to_parse,
                    Some(&root_canon),
                    &mut progress,
                    options.cancel.clone(),
                )
                .await?;
            summary.new_or_updated_tracks += indexed;
            summary.errors += parse_errors;
            summary.cancelled = cancelled;
        }
        progress.advance(0, true);

        // Remove files that disappeared from disk from the database. Only after a complete,
        // non-cancelled walk of an existing directory: an unreachable drive or permission errors
        // must not wipe the library.
        if options.remove_stale && !summary.cancelled && walk_errors == 0 && root_is_dir {
            summary.removed_stale =
                Self::remove_stale(db, state, &root_str, &seen_aliases, &absent).await?;
        }

        info!(
            "Scan finished. Found: {}, Indexed: {}, Skipped (unchanged): {}, Errors: {}, Cancelled: {}",
            summary.total_files_found,
            summary.new_or_updated_tracks,
            summary.skipped_unchanged,
            summary.errors,
            summary.cancelled
        );

        Ok(summary)
    }

    /// New files, changed files, and every known file in force mode need a tag read.
    fn needs_parse(state: &ScanState, file: &ScannedFile, options: &ScanOptions) -> bool {
        let Some(entry) = state.known.get(&file.path_str) else {
            return true;
        };
        options.force
            || entry.file_size != file.file_size
            || entry.modified_time != file.modified_time
            || entry.tag_version < CURRENT_TAG_VERSION
    }
}
