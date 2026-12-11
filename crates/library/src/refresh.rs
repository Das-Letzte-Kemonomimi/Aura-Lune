//! "Refresh library": re-validate every row, re-read tags, relink moved files, merge duplicate
//! copies and regroup albums and artists. [`RefreshMode::Quick`] is the cheap variant that only
//! opens new and changed files.
//!
//! Every destructive step runs after an optional `VACUUM INTO` backup, and rows whose drive or
//! library folder is missing (unmounted) or cannot be read are never touched.

use crate::file_check::{check_again, FileChecker};
use crate::mounts::AbsentDrives;
use crate::scan_options::ScanOptions;
use crate::{LibraryError, LibraryScanner};
use domain::album_grouping::{album_dir_key, album_title_key};
use domain::artist_credit::{artist_match_key, primary_artist_name};
use domain::library_dedupe::{
    is_identical, is_relink_match, pick_keeper, DedupeFacts, KeeperFacts, MissingKind,
};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Arc;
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
    let reporter: Reporter = Arc::new(progress);
    let mut summary = RefreshSummary::default();
    let roots: Vec<PathBuf> = roots.iter().filter(|r| r.is_absolute()).cloned().collect();

    report(&reporter, RefreshPhase::Preparing, 0, 0);
    if mode == RefreshMode::Full {
        write_backup(db, backup_path.as_deref(), &mut summary).await?;
    }
    let rows = db.list_refresh_rows().await?;
    let aliases = db.list_track_aliases().await?;
    summary.tracks_checked = rows.len();
    let absent = AbsentDrives::find(db, &roots).await?;

    let check = {
        let (reporter, roots) = (reporter.clone(), roots.clone());
        tokio::task::spawn_blocking(move || {
            check_files(&rows, &aliases, &roots, absent, mode, &reporter)
        })
        .await?
    };
    let destructive = !check.promotions.is_empty()
        || !check.dead_aliases.is_empty()
        || check.statuses.values().any(|k| *k == MissingKind::Missing);
    if mode == RefreshMode::Quick && destructive {
        write_backup(db, backup_path.as_deref(), &mut summary).await?;
    }
    summary.relinked += check.promotions.len();
    for (track_id, alias) in &check.promotions {
        db.promote_alias(*track_id, alias).await?;
    }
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

    read_tags(scanner, db, &check.walk_dirs, mode, &reporter, &mut summary).await?;
    relink_missing(db, &roots, &statuses, &reporter, &mut summary).await?;
    if mode == RefreshMode::Full {
        merge_duplicates(db, &statuses, &reporter, &mut summary).await?;
    }

    // A quick check that found nothing leaves the grouping as it is.
    if mode == RefreshMode::Full || summary.has_changes() {
        report(&reporter, RefreshPhase::GroupingAlbums, 0, 0);
        summary.albums_regrouped = db.reconcile_albums().await?;
        report(&reporter, RefreshPhase::GroupingArtists, 0, 0);
        summary.artists_merged = db.reconcile_artists().await?;
    }
    report(&reporter, RefreshPhase::Finishing, 0, 0);
    if mode == RefreshMode::Full {
        db.optimize().await?;
    }

    info!("Library refresh ({mode:?}) finished: {summary:?}");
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
    reporter: &Reporter,
) -> FileCheck {
    // A quick check must not import the neighbours of single files added outside the folders.
    let walk_albums = mode == RefreshMode::Full;
    let checker = FileChecker::new(roots, absent);

    let mut statuses = HashMap::with_capacity(rows.len());
    let mut dirs: BTreeSet<PathBuf> = roots.iter().filter(|r| r.is_dir()).cloned().collect();
    for (i, row) in rows.iter().enumerate() {
        if i % CHECK_PROGRESS_EVERY == 0 {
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

/// Scans every folder without deleting anything (full mode re-reads unchanged files too);
/// progress adds up across folders.
async fn read_tags(
    scanner: &LibraryScanner,
    db: &Database,
    dirs: &[PathBuf],
    mode: RefreshMode,
    reporter: &Reporter,
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    report(reporter, RefreshPhase::ReadingTags, 0, 0);
    let mut done_before = 0usize;
    for dir in dirs {
        let reporter = reporter.clone();
        let offset = done_before;
        let options = ScanOptions {
            force: mode == RefreshMode::Full,
            remove_stale: false,
            progress: Some(Arc::new(move |p| {
                report(
                    &reporter,
                    RefreshPhase::ReadingTags,
                    offset + p.processed,
                    offset + p.total,
                )
            })),
        };
        let scanned = scanner
            .scan_directory_with_options(dir, db, &options)
            .await?;
        done_before += scanned.total_files_found;
        summary.tags_reread += scanned.new_or_updated_tracks;
        summary.errors += scanned.errors;
    }
    Ok(())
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

/// Rows with files on disk (new rows from the rescan included), bucketed by title and artist.
fn present_buckets<'a>(
    rows: &'a [RefreshTrackRow],
    statuses: &HashMap<i64, MissingKind>,
) -> HashMap<(String, String), Vec<(&'a RefreshTrackRow, DedupeFacts)>> {
    let mut buckets: HashMap<(String, String), Vec<_>> = HashMap::new();
    for row in rows {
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
            .push((row, facts));
    }
    buckets
}

/// Moves the plays of vanished files to their moved copies; deletes the rest.
async fn relink_missing(
    db: &Database,
    roots: &[PathBuf],
    statuses: &HashMap<i64, MissingKind>,
    reporter: &Reporter,
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    let rows = db.list_refresh_rows().await?;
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
    let buckets = present_buckets(&rows, statuses);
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
            .min_by_key(|(c, _)| (statuses.contains_key(&c.id), c.id))
            .map(|(c, _)| c.id);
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
    statuses: &HashMap<i64, MissingKind>,
    reporter: &Reporter,
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    let rows = db.list_refresh_rows().await?;
    let buckets = present_buckets(&rows, statuses);
    let total = buckets.len();
    for (i, members) in buckets.values().enumerate() {
        if i % CHECK_PROGRESS_EVERY == 0 {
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
                    let row = members[idx].0;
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
                .map(|&idx| members[idx].0)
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
