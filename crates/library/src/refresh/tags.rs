//! Reads the tags of whole folders.

use super::*;

/// Reads the tags of whole folders for one refresh.
pub(super) struct TagReader<'a> {
    pub(super) scanner: &'a LibraryScanner,
    pub(super) db: &'a Database,
    pub(super) mode: RefreshMode,
    pub(super) cancel: Option<Arc<AtomicBool>>,
    pub(super) reporter: &'a Reporter,
}

impl TagReader<'_> {
    /// Scans every folder without deleting anything (full mode re-reads unchanged files too);
    /// reuses one `ScanState` across folders and adds progress up across them.
    pub(super) async fn read(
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
            summary.relinked += scanned.respelled;
            summary.errors += scanned.errors;
            if scanned.cancelled {
                summary.cancelled = true;
                break;
            }
        }
        Ok(())
    }

    /// Reads single files again.
    pub(super) async fn read_files(
        &self,
        files: &[PathBuf],
        summary: &mut RefreshSummary,
    ) -> Result<(), LibraryError> {
        if files.is_empty() || is_cancelled(self.cancel.as_ref()) {
            return Ok(());
        }
        let options = ScanOptions {
            cancel: self.cancel.clone(),
            ..ScanOptions::default()
        };
        let scanned = self
            .scanner
            .scan_paths_with_options(files, self.db, &options)
            .await?;
        summary.tags_reread += scanned.new_or_updated_tracks;
        summary.relinked += scanned.respelled;
        summary.errors += scanned.errors;
        summary.cancelled |= scanned.cancelled;
        Ok(())
    }
}
