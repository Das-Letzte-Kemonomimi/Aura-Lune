//! The quick refresh: looks only at what changed on disk.

use super::*;

/// How often (in rows) the file check reports progress.
const CHECK_PROGRESS_EVERY: usize = 200;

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
    let (mut statuses, promotions, dead_aliases, mut copies_away) = {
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
            let mut copies_away = HashSet::new();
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
                    MissingKind::Missing => dead_aliases.push((*track_id, alias.clone())),
                    MissingKind::Unavailable => {
                        copies_away.insert(*track_id);
                    }
                }
            }
            (statuses, promotions, dead_aliases, copies_away)
        })
        .await?
    };
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }

    let has_missing = statuses.values().any(|k| *k == MissingKind::Missing);
    // A song that only waits for the drive of its copy is missing at every check until then. It
    // gets a backup below if it moves, or its backups would push out the ones worth keeping.
    let may_delete = statuses
        .iter()
        .any(|(id, kind)| *kind == MissingKind::Missing && !copies_away.contains(id));
    if !promotions.is_empty() || !dead_aliases.is_empty() || may_delete {
        write_backup(db, backup_path, &mut summary).await?;
    }

    summary.relinked += promotions.len();
    db.promote_aliases(&promotions).await?;
    forget_dead_aliases(db, roots, dead_aliases, &mut copies_away).await?;

    for (track_id, _) in &promotions {
        statuses.insert(*track_id, MissingKind::Present);
    }
    summary.unavailable_kept = statuses
        .values()
        .filter(|k| **k == MissingKind::Unavailable)
        .count();

    if has_missing {
        let mut rows = Arc::new(db.list_refresh_rows().await?);
        let statuses = Arc::new(statuses);
        let unavailable_before = summary.unavailable_kept;
        let mut gone =
            sort_missing(db, roots, &rows, &statuses, &copies_away, &mut summary).await?;
        if gone.has_deletions() {
            // A file may have moved into a folder after it was walked.
            look_again(&reader, &walk_dirs, &mut summary).await?;
            if is_cancelled(cancel.as_ref()) {
                summary.cancelled = true;
                return Ok(summary);
            }
            rows = Arc::new(db.list_refresh_rows().await?);
            summary.unavailable_kept = unavailable_before;
            gone = sort_missing(db, roots, &rows, &statuses, &copies_away, &mut summary).await?;
        }
        if !gone.moved.is_empty() && summary.backup_path.is_none() {
            write_backup(db, backup_path, &mut summary).await?;
        }
        relink_missing(db, gone, reporter, &mut summary).await?;
    }

    let changed = summary.change_count();
    regroup_and_tidy(db, changed, reporter, &mut summary).await;
    info!("Library refresh (Quick) finished: {summary:?}");
    Ok(summary)
}

/// Walks the folders once more and adds the files that showed up since the first walk.
async fn look_again(
    reader: &TagReader<'_>,
    walk_dirs: &[PathBuf],
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    let mut scan_state = LibraryScanner::load_scan_state(reader.db).await;
    // A file that cannot be read fails in both walks, but is one error.
    let errors_before = std::mem::take(&mut summary.errors);
    reader.read(&mut scan_state, walk_dirs, summary).await?;
    summary.errors = summary.errors.max(errors_before);
    Ok(())
}

pub(super) struct FileCheck {
    pub(super) statuses: HashMap<i64, MissingKind>,
    /// `(track id, alias path)`: the track's own file is gone, its merged copy takes over.
    pub(super) promotions: Vec<(i64, String)>,
    /// `(track id, alias path)`: aliases whose files are gone from a mounted drive.
    pub(super) dead_aliases: Vec<(i64, String)>,
    /// Tracks with a merged copy on an absent drive or in a folder that cannot be read.
    pub(super) copies_away: HashSet<i64>,
    /// Folders to walk: the library folders that exist.
    pub(super) walk_dirs: Vec<PathBuf>,
    /// Files outside them, to read one by one: a song from the desktop must not bring in
    /// everything around it.
    pub(super) loose_files: Vec<PathBuf>,
}

/// Stats every stored path (blocking).
pub(super) fn check_files(
    rows: &[RefreshTrackRow],
    aliases: &[(String, i64)],
    roots: &[PathBuf],
    absent: AbsentDrives,
    cancel: Option<&AtomicBool>,
    reporter: &Reporter,
) -> FileCheck {
    let checker = FileChecker::new(roots, absent);

    let mut statuses = HashMap::with_capacity(rows.len());
    let walk_dirs = collapse_dirs(roots.iter().filter(|r| r.is_dir()).cloned().collect());
    let is_loose =
        |path: &Path| path.is_absolute() && !walk_dirs.iter().any(|d| path.starts_with(d));
    let mut loose_files = Vec::new();
    for (i, row) in rows.iter().enumerate() {
        if i % CHECK_PROGRESS_EVERY == 0 {
            if cancel.is_some_and(|c| c.load(Ordering::Acquire)) {
                break;
            }
            report(reporter, RefreshPhase::CheckingFiles, i, rows.len());
        }
        let path = Path::new(&row.path);
        let kind = checker.classify(path);
        if kind == MissingKind::Present && is_loose(path) {
            loose_files.push(path.to_path_buf());
        }
        statuses.insert(row.id, kind);
    }

    let mut promotions = Vec::new();
    let mut promoted: HashMap<i64, ()> = HashMap::new();
    let mut dead_aliases = Vec::new();
    let mut copies_away = HashSet::new();
    for (alias, track_id) in aliases {
        match checker.classify(Path::new(alias)) {
            MissingKind::Present => {
                let own_file_gone = statuses
                    .get(track_id)
                    .is_some_and(|k| *k != MissingKind::Present);
                if own_file_gone && promoted.insert(*track_id, ()).is_none() {
                    promotions.push((*track_id, alias.clone()));
                    if is_loose(Path::new(alias)) {
                        loose_files.push(PathBuf::from(alias));
                    }
                }
            }
            MissingKind::Missing => dead_aliases.push((*track_id, alias.clone())),
            MissingKind::Unavailable => {
                copies_away.insert(*track_id);
            }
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
        copies_away,
        walk_dirs,
        loose_files,
    }
}

/// Forgets the merged copies that are still gone at a second look. The tracks of the others join
/// `copies_away`.
pub(super) async fn forget_dead_aliases(
    db: &Database,
    roots: &[PathBuf],
    dead_aliases: Vec<(i64, String)>,
    copies_away: &mut HashSet<i64>,
) -> Result<(), LibraryError> {
    let paths = dead_aliases.iter().map(|(_, path)| path.clone()).collect();
    let kinds = check_again(db, roots, paths).await?;
    let mut confirmed = Vec::new();
    for ((track_id, path), kind) in dead_aliases.into_iter().zip(kinds) {
        if kind == MissingKind::Missing {
            confirmed.push(path);
        } else {
            copies_away.insert(track_id);
        }
    }
    db.delete_alias_paths(&confirmed).await?;
    Ok(())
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
