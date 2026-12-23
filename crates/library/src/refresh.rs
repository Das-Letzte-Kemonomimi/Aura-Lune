//! "Refresh library": re-validate every row, re-read tags, relink moved files, merge duplicate
//! copies and regroup albums and artists. [`RefreshMode::Quick`] is the cheap variant that only
//! opens new and changed files.
//!
//! Every destructive step runs after an optional `VACUUM INTO` backup, and rows whose drive or
//! library folder is missing (unmounted) or cannot be read are never touched.

use crate::file_check::{FileChecker, check_again};
use crate::mounts::AbsentDrives;
use crate::scan_options::ScanOptions;
use crate::scanner::ScanState;
use crate::{LibraryError, LibraryScanner};
use domain::album_grouping::{album_dir_key, album_title_key};
use domain::artist_credit::{artist_match_key, primary_artist_name};
use domain::library_dedupe::{
    DedupeFacts, KeeperFacts, MissingKind, is_identical, is_relink_match, pick_keeper,
};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use storage::{Database, RefreshTrackRow};
use tracing::info;

/// How often (in rows) the file check reports progress.
const CHECK_PROGRESS_EVERY: usize = 200;

/// How much work a refresh does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RefreshMode {
    /// Check for changes: walk the library folders, read only new and changed files, relink
    /// moved files and drop vanished ones. A backup is written only if a row is about to move
    /// or go.
    Quick,
    /// Re-read every tag, also in album folders outside the library folders, and merge duplicates.
    Full,
}

/// The step a running refresh is in, in order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum RefreshPhase {
    Preparing,
    Walking,
    CheckingFiles,
    ReadingTags,
    Relinking,
    MergingDuplicates,
    GroupingAlbums,
    GroupingArtists,
    Finishing,
}

impl RefreshPhase {
    /// The kebab-case name used in progress events.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Preparing => "preparing",
            Self::Walking => "walking",
            Self::CheckingFiles => "checking-files",
            Self::ReadingTags => "reading-tags",
            Self::Relinking => "relinking",
            Self::MergingDuplicates => "merging-duplicates",
            Self::GroupingAlbums => "grouping-albums",
            Self::GroupingArtists => "grouping-artists",
            Self::Finishing => "finishing",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct RefreshProgress {
    pub phase: RefreshPhase,
    pub processed: usize,
    pub total: usize,
}

/// What a refresh changed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct RefreshSummary {
    pub tracks_checked: usize,
    pub tags_reread: usize,
    /// Rows deleted because their file is gone (and no moved copy was found).
    pub missing_removed: usize,
    /// Rows whose file moved: plays and playlists now point at the new location.
    pub relinked: usize,
    pub duplicates_merged: usize,
    /// Same title and artist but not provably the same recording; left for the Duplicate Finder.
    pub possible_duplicates: usize,
    /// Rows kept because their drive or library folder is not there, or cannot be read.
    pub unavailable_kept: usize,
    pub albums_regrouped: usize,
    pub artists_merged: usize,
    pub errors: usize,
    pub backup_path: Option<PathBuf>,
    pub cancelled: bool,
}

impl RefreshSummary {
    /// How many tracks were added, re-read, moved, merged or removed.
    pub fn change_count(&self) -> usize {
        self.tags_reread + self.missing_removed + self.relinked + self.duplicates_merged
    }

    /// Whether any track was added, re-read, moved, merged or removed.
    pub fn has_changes(&self) -> bool {
        self.change_count() > 0
    }
}

type Reporter = Arc<dyn Fn(RefreshProgress) + Send + Sync>;

fn report(reporter: &Reporter, phase: RefreshPhase, processed: usize, total: usize) {
    reporter(RefreshProgress {
        phase,
        processed,
        total,
    });
}

fn is_cancelled(cancel: Option<&Arc<AtomicBool>>) -> bool {
    cancel.is_some_and(|c| c.load(Ordering::Acquire))
}

/// Runs a library refresh. `roots` are the stored library folders (anchors for the
/// unmounted-drive check); `backup_path`, when set, receives a database copy before anything
/// destructive happens.
pub async fn refresh_library(
    scanner: &LibraryScanner,
    db: &Database,
    roots: &[PathBuf],
    mode: RefreshMode,
    backup_path: Option<PathBuf>,
    progress: impl Fn(RefreshProgress) + Send + Sync + 'static,
) -> Result<RefreshSummary, LibraryError> {
    refresh_library_with_cancel(scanner, db, roots, mode, backup_path, None, progress).await
}

/// Variant of [`refresh_library`] supporting cooperative cancellation.
pub async fn refresh_library_with_cancel(
    scanner: &LibraryScanner,
    db: &Database,
    roots: &[PathBuf],
    mode: RefreshMode,
    backup_path: Option<PathBuf>,
    cancel: Option<Arc<AtomicBool>>,
    progress: impl Fn(RefreshProgress) + Send + Sync + 'static,
) -> Result<RefreshSummary, LibraryError> {
    let reporter: Reporter = Arc::new(progress);
    let mut summary = RefreshSummary::default();
    let roots: Vec<PathBuf> = roots.iter().filter(|r| r.is_absolute()).cloned().collect();

    report(&reporter, RefreshPhase::Preparing, 0, 0);
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }

    if mode == RefreshMode::Quick {
        return refresh_quick(
            scanner,
            db,
            &roots,
            backup_path.as_deref(),
            cancel,
            &reporter,
            summary,
        )
        .await;
    }

    write_backup(db, backup_path.as_deref(), &mut summary).await?;
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }
    let rows = db.list_refresh_rows().await?;
    let aliases = db.list_track_aliases().await?;
    summary.tracks_checked = rows.len();
    let absent = AbsentDrives::find(db, &roots).await?;

    let check = {
        let (reporter, roots, cancel) = (reporter.clone(), roots.clone(), cancel.clone());
        tokio::task::spawn_blocking(move || {
            check_files(
                &rows,
                &aliases,
                &roots,
                absent,
                mode,
                cancel.as_deref(),
                &reporter,
            )
        })
        .await?
    };
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }
    summary.relinked += check.promotions.len();
    db.promote_aliases(&check.promotions).await?;
    let kinds = check_again(db, &roots, check.dead_aliases.clone()).await?;
    let dead_aliases: Vec<String> = check
        .dead_aliases
        .into_iter()
        .zip(kinds)
        .filter_map(|(path, kind)| (kind == MissingKind::Missing).then_some(path))
        .collect();
    db.delete_alias_paths(&dead_aliases).await?;
    let mut statuses = check.statuses;
    for (track_id, _) in &check.promotions {
        statuses.insert(*track_id, MissingKind::Present);
    }
    summary.unavailable_kept = statuses
        .values()
        .filter(|k| **k == MissingKind::Unavailable)
        .count();

    let mut scan_state = LibraryScanner::load_scan_state(db).await;
    let reader = TagReader {
        scanner,
        db,
        mode,
        cancel: cancel.clone(),
        reporter: &reporter,
    };
    reader
        .read(&mut scan_state, &check.walk_dirs, &mut summary)
        .await?;
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }
    let statuses = Arc::new(statuses);
    // Read after the tags: they may have changed any row.
    let mut rows = Arc::new(db.list_refresh_rows().await?);
    if statuses.values().any(|k| *k == MissingKind::Missing) {
        let moved_before = summary.relinked;
        relink_missing(db, &roots, &rows, &statuses, &reporter, &mut summary).await?;
        if summary.relinked > moved_before || summary.missing_removed > 0 {
            rows = Arc::new(db.list_refresh_rows().await?);
        }
    }
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }
    merge_duplicates(
        db,
        &rows,
        &statuses,
        cancel.as_deref(),
        &reporter,
        &mut summary,
    )
    .await?;
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }

    report(&reporter, RefreshPhase::GroupingAlbums, 0, 0);
    summary.albums_regrouped = db.reconcile_albums().await?;
    report(&reporter, RefreshPhase::GroupingArtists, 0, 0);
    summary.artists_merged = db.reconcile_artists().await?;
    report(&reporter, RefreshPhase::Finishing, 0, 0);
    db.optimize().await?;

    info!("Library refresh ({mode:?}) finished: {summary:?}");
    Ok(summary)
}

/// Fast path for `RefreshMode::Quick`: walks the stored library roots once, marks every seen
/// track as present without extra `stat()` syscalls, and only classifies unseen rows and aliases.
async fn refresh_quick(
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

async fn write_backup(
    db: &Database,
    dest: Option<&Path>,
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    let Some(dest) = dest else {
        return Ok(());
    };
    db.library_backup_into(dest).await?;
    info!("Library backup written to {}", dest.display());
    summary.backup_path = Some(dest.to_path_buf());
    Ok(())
}

struct FileCheck {
    statuses: HashMap<i64, MissingKind>,
    /// `(track id, alias path)`: the track's own file is gone, its merged copy takes over.
    promotions: Vec<(i64, String)>,
    /// Aliases whose files are gone from a mounted drive.
    dead_aliases: Vec<String>,
    /// Folders to walk: existing roots, plus (full mode) album folders of tracks outside them.
    walk_dirs: Vec<PathBuf>,
}

/// Stats every stored path (blocking).
fn check_files(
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

/// Reads the tags of whole folders for one refresh.
struct TagReader<'a> {
    scanner: &'a LibraryScanner,
    db: &'a Database,
    mode: RefreshMode,
    cancel: Option<Arc<AtomicBool>>,
    reporter: &'a Reporter,
}

impl TagReader<'_> {
    /// Scans every folder without deleting anything (full mode re-reads unchanged files too);
    /// reuses one `ScanState` across folders and adds progress up across them.
    async fn read(
        &self,
        state: &mut ScanState,
        dirs: &[PathBuf],
        summary: &mut RefreshSummary,
    ) -> Result<(), LibraryError> {
        report(self.reporter, RefreshPhase::ReadingTags, 0, 0);
        let mut done_before = 0usize;
        for dir in dirs {
            if is_cancelled(self.cancel.as_ref()) {
                summary.cancelled = true;
                break;
            }
            let reporter_for_walk = self.reporter.clone();
            let reporter_for_read = self.reporter.clone();
            let offset = done_before;
            let options = ScanOptions {
                force: self.mode == RefreshMode::Full,
                remove_stale: false,
                progress: Some(Arc::new(move |p| {
                    report(
                        &reporter_for_read,
                        RefreshPhase::ReadingTags,
                        offset + p.processed,
                        offset + p.total,
                    )
                })),
                cancel: self.cancel.clone(),
                on_walk_progress: Some(Arc::new(move |found| {
                    report(
                        &reporter_for_walk,
                        RefreshPhase::ReadingTags,
                        offset + found,
                        0,
                    )
                })),
            };
            let scanned = self
                .scanner
                .scan_directory_with_state(dir, self.db, state, &options)
                .await?;
            done_before += scanned.total_files_found;
            summary.tags_reread += scanned.new_or_updated_tracks;
            summary.errors += scanned.errors;
            if scanned.cancelled {
                summary.cancelled = true;
                break;
            }
        }
        Ok(())
    }
}

fn dedupe_facts(row: &RefreshTrackRow) -> DedupeFacts {
    DedupeFacts {
        audio_md5: row.audio_md5.clone(),
        title_key: album_title_key(&row.title),
        primary_artist_key: artist_match_key(&primary_artist_name(&row.artist)),
        album_key: album_title_key(row.album_title.as_deref().unwrap_or_default()),
        disc_no: row.disc_no,
        track_no: row.track_no,
        duration_ms: row.duration_ms,
        format: row.format.clone(),
        sample_rate: row.sample_rate,
        channels: row.channels,
        file_stem: Path::new(&row.path)
            .file_stem()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default(),
    }
}

/// Indexes into the refreshed rows with their facts, by title and artist.
type Buckets = HashMap<(String, String), Vec<(usize, DedupeFacts)>>;

/// Rows with files on disk (new rows from the rescan included), bucketed by title and artist.
async fn present_buckets(
    rows: &Arc<Vec<RefreshTrackRow>>,
    statuses: &Arc<HashMap<i64, MissingKind>>,
) -> Result<Buckets, LibraryError> {
    let (rows, statuses) = (rows.clone(), statuses.clone());
    // Normalises the title and artist of every track.
    Ok(tokio::task::spawn_blocking(move || {
        let mut buckets = Buckets::new();
        for (index, row) in rows.iter().enumerate() {
            let present = statuses
                .get(&row.id)
                .is_none_or(|k| *k == MissingKind::Present);
            if !present || !Path::new(&row.path).is_absolute() {
                continue;
            }
            let facts = dedupe_facts(row);
            if facts.title_key.is_empty() {
                continue;
            }
            buckets
                .entry((facts.title_key.clone(), facts.primary_artist_key.clone()))
                .or_default()
                .push((index, facts));
        }
        buckets
    })
    .await?)
}

/// Moves the plays of vanished files to their moved copies; deletes the rest.
async fn relink_missing(
    db: &Database,
    roots: &[PathBuf],
    rows: &Arc<Vec<RefreshTrackRow>>,
    statuses: &Arc<HashMap<i64, MissingKind>>,
    reporter: &Reporter,
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    let suspects: Vec<&RefreshTrackRow> = rows
        .iter()
        .filter(|r| statuses.get(&r.id) == Some(&MissingKind::Missing))
        .collect();
    // At the path the row has now: it may have been renamed since the file check.
    let paths = suspects.iter().map(|r| r.path.clone()).collect();
    let kinds = check_again(db, roots, paths).await?;
    summary.unavailable_kept += kinds
        .iter()
        .filter(|k| **k == MissingKind::Unavailable)
        .count();
    let missing: Vec<&RefreshTrackRow> = suspects
        .into_iter()
        .zip(kinds)
        .filter_map(|(row, kind)| (kind == MissingKind::Missing).then_some(row))
        .collect();
    let buckets = present_buckets(rows, statuses).await?;
    let mut to_delete = Vec::new();
    for (i, row) in missing.iter().enumerate() {
        report(reporter, RefreshPhase::Relinking, i, missing.len());
        let facts = dedupe_facts(row);
        let key = (facts.title_key.clone(), facts.primary_artist_key.clone());
        // Rows added by this rescan (no status yet) are the likeliest new home of a moved file.
        let target = buckets
            .get(&key)
            .into_iter()
            .flatten()
            .filter(|(_, candidate)| is_relink_match(&facts, candidate))
            .map(|(index, _)| rows[*index].id)
            .min_by_key(|id| (statuses.contains_key(id), *id));
        match target {
            Some(keeper) => {
                db.merge_tracks(keeper, &[row.id], &[]).await?;
                summary.relinked += 1;
            }
            None => to_delete.push((row.id, row.album_id)),
        }
    }
    summary.missing_removed = db.delete_tracks_by_ids(&to_delete).await?;
    report(
        reporter,
        RefreshPhase::Relinking,
        missing.len(),
        missing.len(),
    );
    Ok(())
}

/// Merges provably identical copies into one track; the merged copies become aliases.
async fn merge_duplicates(
    db: &Database,
    rows: &Arc<Vec<RefreshTrackRow>>,
    statuses: &Arc<HashMap<i64, MissingKind>>,
    cancel: Option<&AtomicBool>,
    reporter: &Reporter,
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    let buckets = present_buckets(rows, statuses).await?;
    let total = buckets.len();
    for (i, members) in buckets.values().enumerate() {
        if i % CHECK_PROGRESS_EVERY == 0 {
            if cancel.is_some_and(|c| c.load(Ordering::Acquire)) {
                summary.cancelled = true;
                break;
            }
            report(reporter, RefreshPhase::MergingDuplicates, i, total);
        }
        if members.len() < 2 {
            continue;
        }
        let mut clusters: Vec<Vec<usize>> = Vec::new();
        for (idx, (_, facts)) in members.iter().enumerate() {
            match clusters
                .iter_mut()
                .find(|c| is_identical(&members[c[0]].1, facts))
            {
                Some(cluster) => cluster.push(idx),
                None => clusters.push(vec![idx]),
            }
        }
        summary.possible_duplicates += clusters.len() - 1;
        for cluster in clusters.iter().filter(|c| c.len() > 1) {
            let keeper_facts: Vec<KeeperFacts> = cluster
                .iter()
                .map(|&idx| {
                    let row = &rows[members[idx].0];
                    KeeperFacts {
                        id: row.id,
                        file_exists: true,
                        bit_depth: row.bit_depth,
                        sample_rate: row.sample_rate,
                        format: row.format.clone(),
                        file_size: row.file_size,
                    }
                })
                .collect();
            let keeper = keeper_facts[pick_keeper(&keeper_facts)].id;
            let copies: Vec<&RefreshTrackRow> = cluster
                .iter()
                .map(|&idx| &rows[members[idx].0])
                .filter(|row| row.id != keeper)
                .collect();
            let ids: Vec<i64> = copies.iter().map(|r| r.id).collect();
            let paths: Vec<String> = copies.iter().map(|r| r.path.clone()).collect();
            summary.duplicates_merged += db.merge_tracks(keeper, &ids, &paths).await?.merged;
        }
    }
    report(reporter, RefreshPhase::MergingDuplicates, total, total);
    Ok(())
}
