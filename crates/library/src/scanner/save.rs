//! What a scan writes: parsed tracks, recovered covers and the removal of vanished files.

use super::*;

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
    /// survive. Rows on an absent drive stay.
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
        let copies = Self::copies_elsewhere(state, &stale).await?;
        stale.retain(|(id, _)| !copies.contains_key(id));
        for (track_id, copy) in copies {
            info!("Track {track_id} now plays from its merged copy {copy}");
            promotions.push((track_id, copy));
        }
        db.promote_aliases(&promotions).await?;
        let removed = db.delete_tracks_by_ids(&stale).await?;
        if removed > 0 {
            info!("Removed {} missing tracks from the database", removed);
        }
        Ok(removed)
    }

    /// For each of the `stale` rows that has one, a merged copy that is still on disk. The walk
    /// did not see these copies, so they are outside the scanned folder.
    async fn copies_elsewhere(
        state: &ScanState,
        stale: &[(i64, Option<i64>)],
    ) -> Result<HashMap<i64, String>, LibraryError> {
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
        Ok(tokio::task::spawn_blocking(move || {
            let mut found = HashMap::new();
            for (id, path) in copies {
                if !found.contains_key(&id) && Path::new(&path).is_file() {
                    found.insert(id, path);
                }
            }
            found
        })
        .await?)
    }
}
