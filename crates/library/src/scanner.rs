use crate::cover_finder::{find_folder_cover_cached, ScanContext};
use crate::mounts::AbsentDrives;
use crate::scan_options::{ProgressThrottle, ScanOptions};
use crate::tag_reader::read_track_file_cached;
use crate::walk::{walk_audio_files_with_cancel, ScannedFile, WalkResult};
use crate::worker_pool::{run_blocking_worker_pool_with_cancel, SCAN_DB_BATCH_SIZE};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use storage::{Database, ScannedTrack, TrackScanEntry, CURRENT_TAG_VERSION};
use thiserror::Error;
use tokio::sync::mpsc;
use tracing::{debug, info, warn};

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
    pub errors: usize,
    /// Number of records removed from the database because their files disappeared from disk.
    pub removed_stale: usize,
    /// `true` when the scan stopped early due to cooperative cancellation.
    pub cancelled: bool,
}

impl ScanSummary {
    pub(crate) fn add(&mut self, other: &ScanSummary) {
        self.total_files_found += other.total_files_found;
        self.new_or_updated_tracks += other.new_or_updated_tracks;
        self.skipped_unchanged += other.skipped_unchanged;
        self.errors += other.errors;
        self.removed_stale += other.removed_stale;
        self.cancelled |= other.cancelled;
    }
}

pub(crate) struct ScanState {
    pub(crate) known: HashMap<String, TrackScanEntry>,
    /// Paths of merged duplicate copies (`track_path_aliases`) and the track each resolves to.
    pub(crate) aliases: HashMap<String, i64>,
    pub(crate) missing_covers: HashMap<String, i64>,
    pub(crate) recovered_albums: HashSet<i64>,
    pub(crate) checked_cover_dirs: HashSet<(i64, PathBuf)>,
    pub(crate) context: Arc<ScanContext>,
    /// Track IDs inserted or updated during this scan session (for incremental artist reconcile).
    pub(crate) touched_track_ids: Vec<i64>,
}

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
        let (summary, _touched) = self.scan_directory_detailed(dir, db, options).await?;
        Ok(summary)
    }

    /// Recursive scan of `dir` returning both the summary and the IDs of inserted/updated tracks.
    pub async fn scan_directory_detailed(
        &self,
        dir: impl AsRef<Path>,
        db: &Database,
        options: &ScanOptions,
    ) -> Result<(ScanSummary, Vec<i64>), LibraryError> {
        let mut state = Self::load_scan_state(db).await;
        let summary = self
            .scan_directory_with_state(dir.as_ref(), db, &mut state, options)
            .await?;
        Ok((summary, state.touched_track_ids))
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
            touched_track_ids: Vec::new(),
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
            touched_track_ids: Vec::new(),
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
            {
                if !state.recovered_albums.contains(&album_id)
                    && state
                        .checked_cover_dirs
                        .insert((album_id, parent.to_path_buf()))
                {
                    cover_recovery_candidates.push((album_id, parent.to_path_buf()));
                }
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

    async fn recover_covers(
        &self,
        db: &Database,
        state: &mut ScanState,
        candidates: Vec<(i64, PathBuf)>,
        root_canon: &Path,
    ) -> Result<(), LibraryError> {
        let ctx = state.context.clone();
        let canon_root = root_canon.to_path_buf();
        let resolved_covers = tokio::task::spawn_blocking(move || {
            candidates
                .into_iter()
                .filter_map(|(album_id, parent)| {
                    find_folder_cover_cached(&ctx, &parent, Some(&canon_root))
                        .map(|cover| (album_id, cover.display().to_string()))
                })
                .collect::<Vec<_>>()
        })
        .await?;

        // The first folder with a cover wins.
        let mut found: Vec<(i64, String)> = Vec::new();
        for (album_id, cover) in resolved_covers {
            if state.recovered_albums.insert(album_id) {
                found.push((album_id, cover));
            }
        }
        if found.is_empty() {
            return Ok(());
        }
        if let Err(e) = db.update_album_covers(&found).await {
            warn!("Could not save the covers found in album folders: {e}");
            for (album_id, _) in &found {
                state.recovered_albums.remove(album_id);
            }
        }
        Ok(())
    }

    /// Reads tags on the dedicated low-priority pool and writes them in batches.
    /// Returns `(indexed, errors, cancelled)`.
    pub(crate) async fn parse_and_save(
        &self,
        db: &Database,
        state: &mut ScanState,
        to_parse: Vec<ScannedFile>,
        root_canon: Option<&Path>,
        progress: &mut ProgressThrottle,
        cancel: Option<Arc<AtomicBool>>,
    ) -> Result<(usize, usize, bool), LibraryError> {
        let (tx, rx) = mpsc::channel::<Option<ScannedTrack>>(SCAN_DB_BATCH_SIZE * 2);
        let cache_dir = self.cache_dir.clone();
        let ctx = state.context.clone();
        let canon_root = root_canon.map(Path::to_path_buf);
        let worker_cancel = cancel.clone();

        let producer = run_blocking_worker_pool_with_cancel(
            to_parse,
            move |file| {
                Some(
                    match read_track_file_cached(
                        &cache_dir,
                        &file.path,
                        &file.path_str,
                        file.file_size,
                        file.modified_time,
                        canon_root.as_deref(),
                        &ctx,
                    ) {
                        Ok(parsed) => {
                            debug!("Indexed: {}", file.path.display());
                            Some(parsed)
                        }
                        Err(err) => {
                            warn!(
                                "Failed to read tags from {}: {:?}",
                                file.path.display(),
                                err
                            );
                            None
                        }
                    },
                )
            },
            tx,
            worker_cancel,
        );

        let writer = async {
            // Owned here so that a failed write drops it, which unblocks the tag readers.
            let mut rx = rx;
            let mut batch: Vec<ScannedTrack> = Vec::with_capacity(SCAN_DB_BATCH_SIZE);
            let mut indexed = 0usize;
            let mut errors = 0usize;
            let mut saved_ids: Vec<i64> = Vec::new();

            while let Some(msg) = rx.recv().await {
                match msg {
                    Some(track) => batch.push(track),
                    None => errors += 1,
                }
                if batch.len() >= SCAN_DB_BATCH_SIZE {
                    let saved = db.save_scanned_tracks(&batch).await?;
                    indexed += saved.len();
                    saved_ids.extend(saved);
                    batch.clear();
                    progress.advance(1, true);
                    tokio::task::yield_now().await;
                } else {
                    progress.advance(1, false);
                }
            }
            if !batch.is_empty() {
                let saved = db.save_scanned_tracks(&batch).await?;
                indexed += saved.len();
                saved_ids.extend(saved);
            }
            Ok::<(usize, usize, Vec<i64>), LibraryError>((indexed, errors, saved_ids))
        };

        let ((), write_res) = tokio::join!(producer, writer);
        let (indexed, errors, saved_ids) = write_res?;
        state.touched_track_ids.extend(saved_ids);
        let cancelled = cancel.is_some_and(|c| c.load(Ordering::Acquire));
        Ok((indexed, errors, cancelled))
    }

    /// Deletes rows under `root_str` whose files were not seen. A row whose merged copy is still
    /// there gets that copy as its path instead, so its plays survive. Rows on an absent drive
    /// stay.
    async fn remove_stale(
        db: &Database,
        state: &ScanState,
        root_str: &str,
        seen_aliases: &HashMap<i64, String>,
        absent: &AbsentDrives,
    ) -> Result<usize, LibraryError> {
        let sep = if root_str.contains('\\') {
            '\\'
        } else if root_str.contains('/') {
            '/'
        } else {
            std::path::MAIN_SEPARATOR
        };
        let prefix = format!("{}{sep}", root_str.trim_end_matches(['/', '\\']));
        let mut stale: Vec<(i64, Option<i64>)> = Vec::new();
        let mut promotions: Vec<(i64, String)> = Vec::new();
        for (path, entry) in &state.known {
            if entry.visited || !path.starts_with(&prefix) {
                continue;
            }
            if let Some(alias) = seen_aliases.get(&entry.id) {
                info!("Track {} now plays from its merged copy {alias}", entry.id);
                promotions.push((entry.id, alias.clone()));
                continue;
            }
            if !absent.holds(Path::new(path)) {
                stale.push((entry.id, entry.album_id));
            }
        }
        db.promote_aliases(&promotions).await?;
        let removed = db.delete_tracks_by_ids(&stale).await?;
        if removed > 0 {
            info!("Removed {} missing tracks from the database", removed);
        }
        Ok(removed)
    }
}
