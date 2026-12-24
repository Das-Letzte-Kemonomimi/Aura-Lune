//! "Refresh library": re-validate every row, re-read tags, relink moved files, merge duplicate
//! copies and regroup albums and artists. [`RefreshMode::Quick`] is the cheap variant that only
//! opens new and changed files.
//!
//! Every destructive step runs after an optional `VACUUM INTO` backup, and rows whose drive or
//! library folder is missing (unmounted) or cannot be read are never touched.

mod progress;
mod quick;
mod relink;
mod tags;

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

pub use progress::*;
use progress::{Reporter, is_cancelled, report};
use quick::{CHECK_PROGRESS_EVERY, check_files, refresh_quick};
use relink::{merge_duplicates, relink_missing};
use tags::{TagReader, dedupe_facts};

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

    regroup(db, &reporter, &mut summary).await?;
    report(&reporter, RefreshPhase::Finishing, 0, 0);
    db.optimize().await?;
    db.optimize_search_index().await?;

    info!("Library refresh ({mode:?}) finished: {summary:?}");
    Ok(summary)
}

/// Brings albums and artists in line with the tags.
async fn regroup(
    db: &Database,
    reporter: &Reporter,
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    report(reporter, RefreshPhase::GroupingAlbums, 0, 0);
    let regrouped = db.reconcile_library().await?;
    summary.albums_regrouped = regrouped.albums_regrouped;
    summary.artists_merged = regrouped.artists_merged;
    Ok(())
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
