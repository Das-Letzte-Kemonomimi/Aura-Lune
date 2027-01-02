//! "Refresh library": re-validate every row, re-read tags, relink moved files, merge duplicate
//! copies and regroup albums and artists. [`RefreshMode::Quick`] is the cheap variant that only
//! opens new and changed files.
//!
//! Every destructive step runs after an optional `VACUUM INTO` backup, and rows whose drive or
//! library folder is missing (unmounted) or cannot be read are never touched.

mod changed_paths;
mod check;
mod duplicates;
mod progress;
mod read;
mod relink;
mod scan;

use crate::scan_options::is_set;
use crate::scanner::ScanState;
use crate::{LibraryError, LibraryScanner, tidy_after_scan};
use domain::library_dedupe::MissingKind;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use storage::Database;
use tracing::{info, warn};

pub use changed_paths::refresh_changed_paths;
pub(crate) use duplicates::{Buckets, MERGES_PER_TRANSACTION, bucket_key, present_buckets};
pub use progress::*;
pub use scan::{LibraryScan, scan_into_library};

/// One run of a refresh, and what it has changed so far.
struct Refresh<'a> {
    scanner: &'a LibraryScanner,
    db: &'a Database,
    /// The stored library folders: anchors for the unmounted-drive check.
    roots: Vec<PathBuf>,
    backup_path: Option<PathBuf>,
    cancel: Option<Arc<AtomicBool>>,
    reporter: Reporter,
    summary: RefreshSummary,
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
    cancel: Option<Arc<AtomicBool>>,
    progress: impl Fn(RefreshProgress) + Send + Sync + 'static,
) -> Result<RefreshSummary, LibraryError> {
    let mut refresh = Refresh::new(scanner, db, roots, backup_path, cancel, progress);
    let result = refresh.run(mode).await;
    // Songs read before the stop or the failure sit in provisional albums without artist credits,
    // and a later quick check would find nothing to do.
    let summary = &refresh.summary;
    let unfinished = result.is_err() || (summary.cancelled && summary.has_changes());
    if unfinished && let Err(err) = db.reconcile_library().await {
        warn!("Library regrouping failed: {err}");
    }
    result.map(|()| refresh.summary)
}

impl<'a> Refresh<'a> {
    fn new(
        scanner: &'a LibraryScanner,
        db: &'a Database,
        roots: &[PathBuf],
        backup_path: Option<PathBuf>,
        cancel: Option<Arc<AtomicBool>>,
        progress: impl Fn(RefreshProgress) + Send + Sync + 'static,
    ) -> Self {
        Self {
            scanner,
            db,
            roots: roots.iter().filter(|r| r.is_absolute()).cloned().collect(),
            backup_path,
            cancel,
            reporter: Arc::new(progress),
            summary: RefreshSummary::default(),
        }
    }

    async fn run(&mut self, mode: RefreshMode) -> Result<(), LibraryError> {
        self.report(RefreshPhase::Preparing, 0, 0);
        if self.is_stopped() {
            return Ok(());
        }
        match mode {
            RefreshMode::Quick => self.quick(None).await,
            RefreshMode::Full => self.full().await,
        }
    }

    async fn full(&mut self) -> Result<(), LibraryError> {
        self.write_backup().await?;
        if self.is_stopped() {
            return Ok(());
        }
        let state = ScanState::load(self.db).await?;
        self.summary.tracks_checked = state.known.len();
        let walk_dirs = self.walk_dirs().await?;
        let mut check = self.check_files(&state, &walk_dirs).await?;
        if self.is_stopped() {
            return Ok(());
        }
        self.settle_copies(&mut check).await?;

        // Read after the merged copies took over, which changes paths.
        let mut state = ScanState::load(self.db).await?;
        self.read_folders(&mut state, &walk_dirs, RefreshMode::Full)
            .await?;
        self.read_files(&check.loose_files).await?;
        if self.is_stopped() {
            return Ok(());
        }
        self.settle_missing(&check, &walk_dirs).await?;
        if self.is_stopped() {
            return Ok(());
        }
        self.merge_duplicates(&check).await?;
        if self.is_stopped() {
            return Ok(());
        }
        self.regroup().await?;
        self.report(RefreshPhase::Finishing, 0, 0);
        self.db.optimize().await?;
        self.db.optimize_search_index().await?;
        info!("Library refresh (Full) finished: {:?}", self.summary);
        Ok(())
    }

    /// Walks the stored library roots once, marks every seen track as present without extra
    /// `stat()` syscalls, and only classifies unseen rows and aliases.
    ///
    /// `known_before` are the tracks from before a scan that has just run. The others are as new as
    /// those this refresh adds itself, which makes them the likeliest homes of moved files.
    async fn quick(&mut self, known_before: Option<&HashSet<i64>>) -> Result<(), LibraryError> {
        let mut state = ScanState::load(self.db).await?;
        self.summary.tracks_checked = state.known.len();
        let walk_dirs = self.walk_dirs().await?;
        self.read_folders(&mut state, &walk_dirs, RefreshMode::Quick)
            .await?;
        if self.is_stopped() {
            return Ok(());
        }
        let mut check = self.check_files(&state, &walk_dirs).await?;
        if self.is_stopped() {
            return Ok(());
        }
        if let Some(known) = known_before {
            // A present row without a status is a new one.
            check
                .statuses
                .retain(|id, kind| *kind != MissingKind::Present || known.contains(id));
        }
        // A song that only waits for the drive of its copy is missing at every check until then. It
        // gets a backup below if it moves, or its backups would push out the ones worth keeping.
        let may_delete = check
            .statuses
            .iter()
            .any(|(id, kind)| *kind == MissingKind::Missing && !check.copies_away.contains(id));
        if may_delete || !check.promotions.is_empty() || !check.dead_aliases.is_empty() {
            self.write_backup().await?;
        }
        self.settle_copies(&mut check).await?;
        self.settle_missing(&check, &walk_dirs).await?;
        if self.summary.cancelled {
            return Ok(());
        }
        self.regroup_and_tidy(self.summary.change_count()).await;
        info!("Library refresh (Quick) finished: {:?}", self.summary);
        Ok(())
    }

    fn report(&self, phase: RefreshPhase, processed: usize, total: usize) {
        (self.reporter)(RefreshProgress {
            phase,
            processed,
            total,
        });
    }

    /// Whether the refresh is to end here, which the summary then says.
    fn is_stopped(&mut self) -> bool {
        self.summary.cancelled |= is_set(self.cancel.as_deref());
        self.summary.cancelled
    }

    /// The library folders that exist, without those that lie inside another one: the walk is
    /// recursive.
    async fn walk_dirs(&self) -> Result<Vec<PathBuf>, LibraryError> {
        let mut dirs = self.roots.clone();
        Ok(tokio::task::spawn_blocking(move || {
            dirs.retain(|dir| dir.is_dir());
            dirs.sort_by_cached_key(|dir| (dir.components().count(), dir.clone()));
            let mut outer: Vec<PathBuf> = Vec::new();
            for dir in dirs {
                if !outer
                    .iter()
                    .any(|kept| domain::paths::is_inside(&dir, kept))
                {
                    outer.push(dir);
                }
            }
            outer
        })
        .await?)
    }

    /// Brings albums and artists in line with the tags.
    async fn regroup(&mut self) -> Result<(), LibraryError> {
        self.report(RefreshPhase::GroupingAlbums, 0, 0);
        let regrouped = self.db.reconcile_library().await?;
        self.summary.albums_regrouped += regrouped.albums_regrouped;
        self.summary.artists_merged += regrouped.artists_merged;
        Ok(())
    }

    /// Regroups and tidies the database after `changed` tracks were written or removed. A failure
    /// is only logged: those tracks have changed all the same, and the caller must hear of it.
    async fn regroup_and_tidy(&mut self, changed: usize) {
        if changed > 0
            && let Err(err) = self.regroup().await
        {
            warn!("Library regrouping failed: {err}");
        }
        self.report(RefreshPhase::Finishing, 0, 0);
        if let Err(err) = tidy_after_scan(self.db, changed).await {
            warn!("Tidying the database failed: {err}");
        }
    }

    /// Copies the database to the given place, once in a run.
    async fn write_backup(&mut self) -> Result<(), LibraryError> {
        let Some(dest) = &self.backup_path else {
            return Ok(());
        };
        if self.summary.backup_path.is_none() {
            self.db.library_backup_into(dest).await?;
            info!("Library backup written to {}", dest.display());
            self.summary.backup_path = Some(dest.clone());
        }
        Ok(())
    }
}
