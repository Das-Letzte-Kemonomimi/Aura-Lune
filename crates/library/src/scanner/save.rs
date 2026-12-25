//! What a scan writes: parsed tracks, recovered covers and the removal of vanished files.

use super::*;
use crate::file_check::check_again;
use domain::library_dedupe::MissingKind;

/// App setting: JSON array of the library folders the user scanned (canonical, no nested
/// duplicates).
pub const SETTING_LIBRARY_SCAN_ROOTS: &str = "library.scanRoots";

impl LibraryScanner {
    pub(super) async fn recover_covers(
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
            let mut cache = ScanWriteCache::default();
            let mut batch: Vec<ScannedTrack> = Vec::with_capacity(SCAN_DB_BATCH_SIZE);
            let mut indexed = 0usize;
            let mut errors = 0usize;

            while let Some(msg) = rx.recv().await {
                match msg {
                    Some(track) => batch.push(track),
                    None => errors += 1,
                }
                if batch.len() >= SCAN_DB_BATCH_SIZE {
                    let saved = db.save_scanned_tracks(&batch, &mut cache).await?;
                    indexed += saved.len();
                    batch.clear();
                    progress.advance(1, true);
                    tokio::task::yield_now().await;
                } else {
                    progress.advance(1, false);
                }
            }
            if !batch.is_empty() {
                let saved = db.save_scanned_tracks(&batch, &mut cache).await?;
                indexed += saved.len();
            }
            Ok::<(usize, usize), LibraryError>((indexed, errors))
        };

        let ((), write_res) = tokio::join!(producer, writer);
        let (indexed, errors) = write_res?;
        let cancelled = cancel.is_some_and(|c| c.load(Ordering::Acquire));
        Ok((indexed, errors, cancelled))
    }

    /// Deletes rows under `root_str` whose files were not seen. A row whose merged copy is still
    /// there, in this folder or in another one, gets that copy as its path instead, so its plays
    /// survive. Rows on an absent drive stay, and so do rows with a merged copy on one.
    pub(super) async fn remove_stale(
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
        let copies = Self::copies_elsewhere(db, state, root_str, &stale).await?;
        stale.retain(|(id, _)| !copies.contains_key(id));
        for (track_id, copy) in copies {
            match copy {
                CopyElsewhere::Present(path) => {
                    info!("Track {track_id} now plays from its merged copy {path}");
                    promotions.push((track_id, path));
                }
                CopyElsewhere::Unavailable => {
                    info!("Kept missing track {track_id}: its merged copy cannot be reached now");
                }
            }
        }
        db.promote_aliases(&promotions).await?;
        let removed = db.delete_tracks_by_ids(&stale).await?;
        if removed > 0 {
            info!("Removed {} missing tracks from the database", removed);
        }
        Ok(removed)
    }

    /// What became of the merged copies of the `stale` rows. The walk did not see these copies,
    /// so nearly all of them are outside the scanned folder. A row without an entry has no copy
    /// left.
    async fn copies_elsewhere(
        db: &Database,
        state: &ScanState,
        root_str: &str,
        stale: &[(i64, Option<i64>)],
    ) -> Result<HashMap<i64, CopyElsewhere>, LibraryError> {
        let ids: HashSet<i64> = stale.iter().map(|(id, _)| *id).collect();
        let mut copies: Vec<(i64, String)> = state
            .aliases
            .iter()
            .filter(|(_, id)| ids.contains(id))
            .map(|(path, id)| (*id, path.clone()))
            .collect();
        if copies.is_empty() {
            return Ok(HashMap::new());
        }
        // The same copy every time when there are several.
        copies.sort();
        let mut roots = stored_library_folders(db).await?;
        roots.push(PathBuf::from(root_str));
        let paths = copies.iter().map(|(_, path)| path.clone()).collect();
        let kinds = check_again(db, &roots, paths).await?;

        let mut found: HashMap<i64, CopyElsewhere> = HashMap::new();
        for ((id, path), kind) in copies.into_iter().zip(kinds) {
            match kind {
                MissingKind::Present => {
                    if !matches!(found.get(&id), Some(CopyElsewhere::Present(_))) {
                        found.insert(id, CopyElsewhere::Present(path));
                    }
                }
                MissingKind::Unavailable => {
                    found.entry(id).or_insert(CopyElsewhere::Unavailable);
                }
                MissingKind::Missing => {}
            }
        }
        Ok(found)
    }
}

/// A merged copy that the walk did not see and that is not known to be gone.
enum CopyElsewhere {
    Present(String),
    /// On a drive that is not there, or in a folder that cannot be read.
    Unavailable,
}

async fn stored_library_folders(db: &Database) -> Result<Vec<PathBuf>, LibraryError> {
    let stored: Vec<String> = db
        .get_app_setting(SETTING_LIBRARY_SCAN_ROOTS)
        .await?
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default();
    Ok(stored
        .into_iter()
        .map(|folder| domain::paths::strip_verbatim_prefix(PathBuf::from(folder)))
        .collect())
}
