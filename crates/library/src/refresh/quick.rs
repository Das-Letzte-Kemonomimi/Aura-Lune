//! The quick refresh: looks only at what changed on disk.

use super::*;

/// How often (in rows) the file check reports progress.
pub(super) const CHECK_PROGRESS_EVERY: usize = 200;

/// Fast path for `RefreshMode::Quick`: walks the stored library roots once, marks every seen
/// track as present without extra `stat()` syscalls, and only classifies unseen rows and aliases.
pub(super) async fn refresh_quick(
    scanner: &LibraryScanner,
    db: &Database,
    roots: &[PathBuf],
    backup_path: Option<&Path>,
    cancel: Option<Arc<AtomicBool>>,
    reporter: &Reporter,
    mut summary: RefreshSummary,
) -> Result<RefreshSummary, LibraryError> {
    let mut scan_state = LibraryScanner::load_scan_state(db).await;
    summary.tracks_checked = scan_state.known.len();

    let walk_dirs: Vec<PathBuf> = {
        let dir_set: BTreeSet<PathBuf> = roots.iter().filter(|r| r.is_dir()).cloned().collect();
        collapse_dirs(dir_set)
    };
    let reader = TagReader {
        scanner,
        db,
        mode: RefreshMode::Quick,
        cancel: cancel.clone(),
        reporter,
    };
    reader
        .read(&mut scan_state, &walk_dirs, &mut summary)
        .await?;
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }

    // Only rows NOT seen during the root walk (plus aliases) need a filesystem check.
    let unseen_rows: Vec<(i64, String)> = scan_state
        .known
        .iter()
        .filter(|(_, entry)| !entry.visited)
        .map(|(path, entry)| (entry.id, path.clone()))
        .collect();
    let aliases: Vec<(String, i64)> = scan_state
        .aliases
        .iter()
        .map(|(path, id)| (path.clone(), *id))
        .collect();
    let visited_ids: Vec<i64> = scan_state
        .known
        .values()
        .filter(|entry| entry.visited)
        .map(|entry| entry.id)
        .collect();

    let absent = AbsentDrives::find(db, roots).await?;
    let (statuses, promotions, dead_aliases) = {
        let (roots, reporter, cancel) = (roots.to_vec(), reporter.clone(), cancel.clone());
        tokio::task::spawn_blocking(move || {
            let checker = FileChecker::new(&roots, absent);
            let mut statuses = HashMap::with_capacity(visited_ids.len() + unseen_rows.len());
            for id in visited_ids {
                statuses.insert(id, MissingKind::Present);
            }
            let total = unseen_rows.len();
            for (i, (id, path)) in unseen_rows.iter().enumerate() {
                if i % CHECK_PROGRESS_EVERY == 0 {
                    if is_cancelled(cancel.as_ref()) {
                        break;
                    }
                    report(&reporter, RefreshPhase::CheckingFiles, i, total);
                }
                statuses.insert(*id, checker.classify(Path::new(path)));
            }
            report(&reporter, RefreshPhase::CheckingFiles, total, total);

            let mut promotions = Vec::new();
            let mut promoted: HashMap<i64, ()> = HashMap::new();
            let mut dead_aliases = Vec::new();
            for (alias, track_id) in &aliases {
                match checker.classify(Path::new(alias)) {
                    MissingKind::Present => {
                        let own_file_gone = statuses
                            .get(track_id)
                            .is_some_and(|k| *k != MissingKind::Present);
                        if own_file_gone && promoted.insert(*track_id, ()).is_none() {
                            promotions.push((*track_id, alias.clone()));
                        }
                    }
                    MissingKind::Missing => dead_aliases.push(alias.clone()),
                    MissingKind::Unavailable => {}
                }
            }
            (statuses, promotions, dead_aliases)
        })
        .await?
    };
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }

    let has_missing = statuses.values().any(|k| *k == MissingKind::Missing);
    let destructive = !promotions.is_empty() || !dead_aliases.is_empty() || has_missing;
    if destructive {
        write_backup(db, backup_path, &mut summary).await?;
    }

    summary.relinked += promotions.len();
    db.promote_aliases(&promotions).await?;
    let kinds = check_again(db, roots, dead_aliases.clone()).await?;
    let confirmed_dead: Vec<String> = dead_aliases
        .into_iter()
        .zip(kinds)
        .filter_map(|(path, kind)| (kind == MissingKind::Missing).then_some(path))
        .collect();
    db.delete_alias_paths(&confirmed_dead).await?;

    let mut statuses = statuses;
    for (track_id, _) in &promotions {
        statuses.insert(*track_id, MissingKind::Present);
    }
    summary.unavailable_kept = statuses
        .values()
        .filter(|k| **k == MissingKind::Unavailable)
        .count();

    if has_missing {
        let rows = Arc::new(db.list_refresh_rows().await?);
        let statuses = Arc::new(statuses);
        relink_missing(db, roots, &rows, &statuses, reporter, &mut summary).await?;
    }

    if summary.has_changes() {
        report(reporter, RefreshPhase::GroupingAlbums, 0, 0);
        summary.albums_regrouped = db.reconcile_albums().await?;
        report(reporter, RefreshPhase::GroupingArtists, 0, 0);
        if summary.missing_removed > 0 || summary.relinked > 0 {
            summary.artists_merged = db.reconcile_artists().await?;
        } else {
            let touched: Vec<i64> = scan_state.touched_track_ids;
            summary.artists_merged = db.reconcile_artists_for_tracks(&touched).await?;
        }
    }
    report(reporter, RefreshPhase::Finishing, 0, 0);
    info!("Library refresh (Quick) finished: {summary:?}");
    Ok(summary)
}

pub(super) struct FileCheck {
    pub(super) statuses: HashMap<i64, MissingKind>,
    /// `(track id, alias path)`: the track's own file is gone, its merged copy takes over.
    pub(super) promotions: Vec<(i64, String)>,
    /// Aliases whose files are gone from a mounted drive.
    pub(super) dead_aliases: Vec<String>,
    /// Folders to walk: existing roots, plus (full mode) album folders of tracks outside them.
    pub(super) walk_dirs: Vec<PathBuf>,
}

/// Stats every stored path (blocking).
pub(super) fn check_files(
    rows: &[RefreshTrackRow],
    aliases: &[(String, i64)],
    roots: &[PathBuf],
    absent: AbsentDrives,
    mode: RefreshMode,
    cancel: Option<&AtomicBool>,
    reporter: &Reporter,
) -> FileCheck {
    // A quick check must not import the neighbours of single files added outside the folders.
    let walk_albums = mode == RefreshMode::Full;
    let checker = FileChecker::new(roots, absent);

    let mut statuses = HashMap::with_capacity(rows.len());
    let mut dirs: BTreeSet<PathBuf> = roots.iter().filter(|r| r.is_dir()).cloned().collect();
    for (i, row) in rows.iter().enumerate() {
        if i % CHECK_PROGRESS_EVERY == 0 {
            if cancel.is_some_and(|c| c.load(Ordering::Acquire)) {
                break;
            }
            report(reporter, RefreshPhase::CheckingFiles, i, rows.len());
        }
        let kind = checker.classify(Path::new(&row.path));
        if kind == MissingKind::Present && walk_albums {
            dirs.insert(PathBuf::from(album_dir_key(&row.path)));
        }
        statuses.insert(row.id, kind);
    }

    let mut promotions = Vec::new();
    let mut promoted: HashMap<i64, ()> = HashMap::new();
    let mut dead_aliases = Vec::new();
    for (alias, track_id) in aliases {
        match checker.classify(Path::new(alias)) {
            MissingKind::Present => {
                let own_file_gone = statuses
                    .get(track_id)
                    .is_some_and(|k| *k != MissingKind::Present);
                if own_file_gone && promoted.insert(*track_id, ()).is_none() {
                    promotions.push((*track_id, alias.clone()));
                    if walk_albums {
                        dirs.insert(PathBuf::from(album_dir_key(alias)));
                    }
                }
            }
            MissingKind::Missing => dead_aliases.push(alias.clone()),
            MissingKind::Unavailable => {}
        }
    }
    report(
        reporter,
        RefreshPhase::CheckingFiles,
        rows.len(),
        rows.len(),
    );

    FileCheck {
        statuses,
        promotions,
        dead_aliases,
        walk_dirs: collapse_dirs(dirs),
    }
}

/// Drops every folder that lies inside another one of the set (the walk is recursive).
fn collapse_dirs(dirs: BTreeSet<PathBuf>) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for dir in dirs {
        if dir.as_os_str().is_empty() || out.iter().any(|kept| dir.starts_with(kept)) {
            continue;
        }
        out.push(dir);
    }
    out
}
