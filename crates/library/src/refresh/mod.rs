//! "Refresh library": re-validate every row, re-read tags, relink moved files, merge duplicate
//! copies and regroup albums and artists. [`RefreshMode::Quick`] is the cheap variant that only
//! opens new and changed files.
//!
//! Every destructive step runs after an optional `VACUUM INTO` backup, and rows whose drive or
//! library folder is missing (unmounted) or cannot be read are never touched.

mod changed_paths;
mod progress;
mod quick;
mod relink;
mod scan;
mod tags;

use crate::file_check::{FileChecker, check_again};
use crate::mounts::AbsentDrives;
use crate::scan_options::ScanOptions;
use crate::scanner::ScanState;
use crate::{LibraryError, LibraryScanner, tidy_after_scan};
use domain::library_dedupe::{
    DedupeFacts, KeeperFacts, MissingKind, is_identical, is_relink_match, pick_keeper,
};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use storage::{Database, RefreshTrackRow, TrackMerge};
use tracing::{info, warn};

pub use changed_paths::refresh_changed_paths;
pub use progress::*;
use progress::{Reporter, is_cancelled, report};
use quick::{check_files, forget_dead_aliases, refresh_quick};
use relink::{find_moved, merge_duplicates, relink_missing};
pub use scan::{LibraryScan, scan_into_library};
use tags::TagReader;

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
    let result = run_refresh(scanner, db, roots, mode, backup_path, cancel, &reporter).await;
    // Songs read before the stop or the failure sit in provisional albums without artist credits,
    // and a later quick check would find nothing to do.
    let unfinished = match &result {
        Ok(summary) => summary.cancelled && summary.has_changes(),
        Err(_) => true,
    };
    if unfinished && let Err(err) = db.reconcile_library().await {
        warn!("Library regrouping failed: {err}");
    }
    result
}

async fn run_refresh(
    scanner: &LibraryScanner,
    db: &Database,
    roots: &[PathBuf],
    mode: RefreshMode,
    backup_path: Option<PathBuf>,
    cancel: Option<Arc<AtomicBool>>,
    reporter: &Reporter,
) -> Result<RefreshSummary, LibraryError> {
    let mut summary = RefreshSummary::default();
    let roots = absolute(roots);

    report(reporter, RefreshPhase::Preparing, 0, 0);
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
            reporter,
            None,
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
    let mut copies_away = check.copies_away;
    forget_dead_aliases(db, &roots, check.dead_aliases, &mut copies_away).await?;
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
        reporter,
    };
    reader
        .read(&mut scan_state, &check.walk_dirs, &mut summary)
        .await?;
    reader.read_files(&check.loose_files, &mut summary).await?;
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }
    let statuses = Arc::new(statuses);
    if statuses.values().any(|k| *k == MissingKind::Missing) {
        let gone = find_moved(
            &reader,
            &roots,
            &check.walk_dirs,
            &statuses,
            &copies_away,
            &mut summary,
        )
        .await?;
        if summary.cancelled {
            return Ok(summary);
        }
        relink_missing(db, gone, reporter, &mut summary).await?;
    }
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }
    // Read after the tags and the moves: they may have changed any row.
    let rows = Arc::new(db.list_refresh_rows().await?);
    merge_duplicates(
        db,
        &rows,
        &statuses,
        cancel.as_deref(),
        reporter,
        &mut summary,
    )
    .await?;
    if is_cancelled(cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(summary);
    }

    regroup(db, reporter, &mut summary).await?;
    report(reporter, RefreshPhase::Finishing, 0, 0);
    db.optimize().await?;
    db.optimize_search_index().await?;

    info!("Library refresh ({mode:?}) finished: {summary:?}");
    Ok(summary)
}

fn absolute(roots: &[PathBuf]) -> Vec<PathBuf> {
    roots.iter().filter(|r| r.is_absolute()).cloned().collect()
}

/// Brings albums and artists in line with the tags.
async fn regroup(
    db: &Database,
    reporter: &Reporter,
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    report(reporter, RefreshPhase::GroupingAlbums, 0, 0);
    let regrouped = db.reconcile_library().await?;
    summary.albums_regrouped += regrouped.albums_regrouped;
    summary.artists_merged += regrouped.artists_merged;
    Ok(())
}

/// Regroups and tidies the database after `changed` tracks were written or removed. A failure is
/// only logged: those tracks have changed all the same, and the caller must hear of it.
async fn regroup_and_tidy(
    db: &Database,
    changed: usize,
    reporter: &Reporter,
    summary: &mut RefreshSummary,
) {
    if changed > 0
        && let Err(err) = regroup(db, reporter, summary).await
    {
        warn!("Library regrouping failed: {err}");
    }
    report(reporter, RefreshPhase::Finishing, 0, 0);
    if let Err(err) = tidy_after_scan(db, changed).await {
        warn!("Tidying the database failed: {err}");
    }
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
