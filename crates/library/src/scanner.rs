use crate::cover_finder::{find_folder_cover_cached, ScanContext};
use crate::tag_reader::read_track_file_cached;
use lofty::config::ParseOptions;
use lofty::file::TaggedFileExt;
use lofty::probe::Probe;
use lofty::tag::Accessor;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::UNIX_EPOCH;
use storage::{Database, ScannedTrack, TrackScanEntry, CURRENT_TAG_VERSION};
use thiserror::Error;
use tokio::sync::{mpsc, Semaphore};
use tokio::task::JoinSet;
use tracing::{debug, info, warn};
use walkdir::WalkDir;

const SCAN_DB_BATCH_SIZE: usize = 256;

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
}

/// An audio file found while walking a directory.
struct ScannedFile {
    path: PathBuf,
    path_str: String,
    file_size: i64,
    modified_time: i64,
}

#[derive(Default)]
struct WalkResult {
    root_canon: PathBuf,
    root_str: String,
    root_is_dir: bool,
    files: Vec<ScannedFile>,
    walk_errors: usize,
    /// Files whose metadata could not be read: they still exist, so they must not
    /// be removed from the database as stale.
    unreadable_paths: Vec<String>,
}

struct ScanState {
    known: HashMap<String, TrackScanEntry>,
    missing_covers: HashMap<String, i64>,
    recovered_albums: HashSet<i64>,
    checked_cover_dirs: HashSet<(i64, PathBuf)>,
    context: Arc<ScanContext>,
}

/// Runs a bounded pool of `spawn_blocking` workers over `items` and streams each
/// non-`None` result into `tx`, keeping at most `2 * parallelism` tasks in flight.
async fn run_blocking_worker_pool<I, O, F>(items: Vec<I>, work: F, tx: mpsc::Sender<O>)
where
    I: Send + 'static,
    O: Send + 'static,
    F: Fn(I) -> Option<O> + Send + Sync + 'static,
{
    let parallelism = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .min(8);
    let sem = Arc::new(Semaphore::new(parallelism));
    let work = Arc::new(work);
    let mut join_set: JoinSet<()> = JoinSet::new();

    for item in items {
        let Ok(permit) = sem.clone().acquire_owned().await else {
            break;
        };
        let work = Arc::clone(&work);
        let tx = tx.clone();
        join_set.spawn_blocking(move || {
            let _permit = permit;
            if let Some(output) = work(item) {
                let _ = tx.blocking_send(output);
            }
        });
        while join_set.len() >= parallelism * 2 {
            let _ = join_set.join_next().await;
        }
    }
    while join_set.join_next().await.is_some() {}
    drop(tx);
}

#[derive(Clone)]
pub struct LibraryScanner {
    cache_dir: PathBuf,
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
        let mut state = Self::load_scan_state(db).await;
        self.scan_directory_with_state(dir.as_ref(), db, &mut state)
            .await
    }

    async fn load_scan_state(db: &Database) -> ScanState {
        let (known, missing_covers, album_has_cover) = tokio::join!(
            db.track_scan_index(),
            db.track_album_ids_without_cover(),
            db.album_cover_status_map(),
        );
        ScanState {
            known: known.unwrap_or_default(),
            missing_covers: missing_covers.unwrap_or_default(),
            recovered_albums: HashSet::new(),
            checked_cover_dirs: HashSet::new(),
            context: Arc::new(ScanContext::from_cover_map(
                album_has_cover.unwrap_or_default(),
            )),
        }
    }

    async fn scan_directory_with_state(
        &self,
        root: &Path,
        db: &Database,
        state: &mut ScanState,
    ) -> Result<ScanSummary, LibraryError> {
        info!("Starting incremental scan: {}", root.display());

        let mut summary = ScanSummary::default();

        // Walking the directory, canonicalize and stat are blocking, so they run off the Tokio threads.
        let walk_root = root.to_path_buf();
        let walk = tokio::task::spawn_blocking(move || Self::walk_audio_files(&walk_root)).await?;
        summary.total_files_found += walk.unreadable_paths.len();
        summary.errors += walk.unreadable_paths.len() + walk.walk_errors;

        for u_path in &walk.unreadable_paths {
            if let Some(entry) = state.known.get_mut(u_path) {
                entry.visited = true;
            }
        }

        let mut to_parse = Vec::new();
        let mut cover_recovery_candidates: Vec<(i64, PathBuf)> = Vec::new();

        for file in walk.files {
            summary.total_files_found += 1;
            if let Some(entry) = state.known.get_mut(&file.path_str) {
                entry.visited = true;
                if entry.file_size == file.file_size
                    && entry.modified_time == file.modified_time
                    && entry.tag_version >= CURRENT_TAG_VERSION
                {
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
                    continue;
                }
            }
            to_parse.push(file);
        }

        if !cover_recovery_candidates.is_empty() {
            let ctx = state.context.clone();
            let canon_root = walk.root_canon.clone();
            let resolved_covers = tokio::task::spawn_blocking(move || {
                cover_recovery_candidates
                    .into_iter()
                    .filter_map(|(album_id, parent)| {
                        find_folder_cover_cached(&ctx, &parent, Some(&canon_root))
                            .map(|cover| (album_id, cover.display().to_string()))
                    })
                    .collect::<Vec<_>>()
            })
            .await?;

            for (album_id, cover_str) in resolved_covers {
                if state.recovered_albums.contains(&album_id) {
                    continue;
                }
                if db
                    .update_album_cover(album_id, &cover_str, None)
                    .await
                    .is_ok()
                {
                    state.recovered_albums.insert(album_id);
                }
            }
        }

        if !to_parse.is_empty() {
            let (tx, mut rx) = mpsc::channel::<Option<ScannedTrack>>(SCAN_DB_BATCH_SIZE * 2);
            let cache_dir = self.cache_dir.clone();
            let ctx = state.context.clone();
            let canon_root = walk.root_canon.clone();

            let producer = run_blocking_worker_pool(
                to_parse,
                move |file| {
                    Some(
                        match read_track_file_cached(
                            &cache_dir,
                            &file.path,
                            &file.path_str,
                            file.file_size,
                            file.modified_time,
                            Some(&canon_root),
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
            );

            let writer = async {
                let mut batch: Vec<ScannedTrack> = Vec::with_capacity(SCAN_DB_BATCH_SIZE);
                let mut indexed = 0usize;
                let mut errors = 0usize;

                while let Some(msg) = rx.recv().await {
                    match msg {
                        Some(track) => {
                            batch.push(track);
                            if batch.len() >= SCAN_DB_BATCH_SIZE {
                                let saved = db.save_scanned_tracks(&batch).await?;
                                indexed += saved.len();
                                batch.clear();
                            }
                        }
                        None => errors += 1,
                    }
                }
                if !batch.is_empty() {
                    let saved = db.save_scanned_tracks(&batch).await?;
                    indexed += saved.len();
                }
                Ok::<(usize, usize), LibraryError>((indexed, errors))
            };

            let ((), write_res) = tokio::join!(producer, writer);
            let (indexed, parse_errors) = write_res?;
            summary.new_or_updated_tracks += indexed;
            summary.errors += parse_errors;
        }

        // Remove files that disappeared from disk from the database. Only after a complete walk
        // of an existing directory: an unreachable drive or permission errors must not wipe the library.
        if walk.walk_errors == 0 && walk.root_is_dir {
            let prefix = format!("{}/", walk.root_str.trim_end_matches('/'));
            let stale: Vec<(i64, Option<i64>)> = state
                .known
                .iter()
                .filter(|(path, entry)| !entry.visited && path.starts_with(&prefix))
                .map(|(_, entry)| (entry.id, entry.album_id))
                .collect();
            let removed = db.delete_tracks_by_ids(&stale).await?;
            summary.removed_stale = removed;
            if removed > 0 {
                info!("Removed {} missing tracks from the database", removed);
            }
        }

        info!(
            "Scan finished. Found: {}, Indexed: {}, Skipped (unchanged): {}, Errors: {}",
            summary.total_files_found,
            summary.new_or_updated_tracks,
            summary.skipped_unchanged,
            summary.errors
        );

        Ok(summary)
    }

    /// Scans a list of paths (files and/or directories), e.g. from drag and drop or the file picker.
    pub async fn scan_paths(
        &self,
        paths: &[impl AsRef<Path>],
        db: &Database,
    ) -> Result<ScanSummary, LibraryError> {
        let mut summary = ScanSummary::default();
        let mut state = Self::load_scan_state(db).await;
        for p in paths {
            let path = p.as_ref();
            if path.is_dir() {
                let s = self.scan_directory_with_state(path, db, &mut state).await?;
                summary.total_files_found += s.total_files_found;
                summary.new_or_updated_tracks += s.new_or_updated_tracks;
                summary.skipped_unchanged += s.skipped_unchanged;
                summary.errors += s.errors;
                summary.removed_stale += s.removed_stale;
            } else if path.is_file() {
                if !Self::is_supported_audio_extension(path) {
                    continue;
                }
                summary.total_files_found += 1;
                let path_str = match path.canonicalize() {
                    Ok(cp) => cp.display().to_string(),
                    Err(_) => path.display().to_string(),
                };
                let metadata = match fs::metadata(path) {
                    Ok(m) => m,
                    Err(e) => {
                        warn!(
                            "Failed to read metadata of file {}: {:?}",
                            path.display(),
                            e
                        );
                        summary.errors += 1;
                        continue;
                    }
                };
                let file_size = metadata.len() as i64;
                let modified_time = metadata
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0);

                // Individual dropped/picked files are always re-indexed so tag updates on
                // disk take effect even when file size and 1-second mtime match.
                match self
                    .extract_and_save_track(
                        path,
                        &path_str,
                        file_size,
                        modified_time,
                        None,
                        &state.context,
                        db,
                    )
                    .await
                {
                    Ok(_) => {
                        summary.new_or_updated_tracks += 1;
                        debug!("Indexed: {}", path.display());
                    }
                    Err(err) => {
                        warn!("Failed to read tags from {}: {:?}", path.display(), err);
                        summary.errors += 1;
                    }
                }
            }
        }
        Ok(summary)
    }

    /// Re-reads lightweight tag metadata (currently `genre`) for existing library rows whose
    /// `tag_version` predates [`CURRENT_TAG_VERSION`], without requiring a manual folder rescan.
    pub async fn refresh_outdated_tags(&self, db: &Database) -> Result<usize, LibraryError> {
        let pending = db
            .list_tracks_needing_tag_refresh(CURRENT_TAG_VERSION)
            .await?;
        if pending.is_empty() {
            return Ok(0);
        }

        info!(
            "Refreshing outdated tag metadata (genre) for {} existing library tracks",
            pending.len()
        );

        let (tx, mut rx) = mpsc::channel::<(i64, Option<String>, i64)>(SCAN_DB_BATCH_SIZE * 2);

        let producer = run_blocking_worker_pool(
            pending,
            |(track_id, path_str)| {
                let path = Path::new(&path_str);
                if !path.is_file() {
                    return None;
                }
                let opts = ParseOptions::new()
                    .read_cover_art(false)
                    .read_properties(false);
                let probe = Probe::open(path).ok()?;
                let tagged_file = probe.options(opts).read().ok()?;
                let genre = tagged_file
                    .primary_tag()
                    .or_else(|| tagged_file.first_tag())
                    .and_then(|t| t.genre())
                    .map(|g| g.trim().to_string())
                    .filter(|g| !g.is_empty());
                Some((track_id, genre, CURRENT_TAG_VERSION))
            },
            tx,
        );

        let writer = async {
            let mut batch: Vec<(i64, Option<String>, i64)> = Vec::with_capacity(SCAN_DB_BATCH_SIZE);
            let mut total_updated = 0usize;
            while let Some(update) = rx.recv().await {
                batch.push(update);
                if batch.len() >= SCAN_DB_BATCH_SIZE {
                    total_updated += db.update_track_genres_batch(&batch).await?;
                    batch.clear();
                }
            }
            if !batch.is_empty() {
                total_updated += db.update_track_genres_batch(&batch).await?;
            }
            Ok::<usize, LibraryError>(total_updated)
        };

        let ((), write_res) = tokio::join!(producer, writer);
        let updated = write_res?;
        info!("Refreshed tag metadata for {} library tracks", updated);
        Ok(updated)
    }

    /// Extracts tags and the cover (in `spawn_blocking`), then writes the entities atomically.
    #[allow(clippy::too_many_arguments)]
    async fn extract_and_save_track(
        &self,
        file_path: &Path,
        canonical_path: &str,
        file_size: i64,
        modified_time: i64,
        scan_root: Option<&Path>,
        ctx: &Arc<ScanContext>,
        db: &Database,
    ) -> Result<(), LibraryError> {
        let cache_dir = self.cache_dir.clone();
        let file_path = file_path.to_path_buf();
        let canonical_path = canonical_path.to_string();
        let scan_root = scan_root.map(Path::to_path_buf);
        let ctx = ctx.clone();
        let parsed = tokio::task::spawn_blocking(move || {
            read_track_file_cached(
                &cache_dir,
                &file_path,
                &canonical_path,
                file_size,
                modified_time,
                scan_root.as_deref(),
                &ctx,
            )
        })
        .await??;

        db.save_scanned_track(
            &parsed.record,
            &parsed.album_title,
            &parsed.album_artist,
            parsed.year,
            parsed.cover_path.as_deref(),
            parsed.release_mbid.as_deref(),
        )
        .await?;
        Ok(())
    }

    /// Collects the supported audio files in a directory with their size and modification time.
    fn walk_audio_files(root: &Path) -> WalkResult {
        let root_is_dir = root.is_dir();
        let root_canon = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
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
        for entry in WalkDir::new(&root_canon).follow_links(true) {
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
            if !ft.is_file() || !Self::is_supported_audio_extension(path) {
                continue;
            }
            let path_str = if entry.path_is_symlink() || !symlink_dirs.is_empty() {
                match path.canonicalize() {
                    Ok(p) => p.display().to_string(),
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
            let modified_time = metadata
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            out.files.push(ScannedFile {
                path: path.to_path_buf(),
                path_str,
                file_size: metadata.len() as i64,
                modified_time,
            });
        }
        out
    }
}
