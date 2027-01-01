//! Reads the tags of whole folders and of single files.

use super::*;
use crate::scan_options::ScanOptions;

impl Refresh<'_> {
    /// Scans every folder (full mode re-reads unchanged files too); reuses one `ScanState` across
    /// folders and adds progress up across them.
    pub(super) async fn read_folders(
        &mut self,
        state: &mut ScanState,
        dirs: &[PathBuf],
        mode: RefreshMode,
    ) -> Result<(), LibraryError> {
        self.report(RefreshPhase::ReadingTags, 0, 0);
        let mut done_before = 0;
        for dir in dirs {
            if self.is_stopped() {
                break;
            }
            let report = {
                let reporter = self.reporter.clone();
                move |processed, total| {
                    reporter(RefreshProgress {
                        phase: RefreshPhase::ReadingTags,
                        processed,
                        total,
                    });
                }
            };
            let report_walk = report.clone();
            let options = ScanOptions {
                force: mode == RefreshMode::Full,
                progress: Some(Arc::new(move |p| {
                    report(done_before + p.processed, done_before + p.total);
                })),
                cancel: self.cancel.clone(),
                on_walk_progress: Some(Arc::new(move |found| report_walk(done_before + found, 0))),
            };
            let scanned = self
                .scanner
                .scan_folder(dir, self.db, state, &options)
                .await?;
            done_before += scanned.total_files_found;
            self.summary.add_scan(&scanned);
        }
        Ok(())
    }

    /// Reads single files again.
    pub(super) async fn read_files(&mut self, files: &[PathBuf]) -> Result<(), LibraryError> {
        if files.is_empty() || self.is_stopped() {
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
        self.summary.add_scan(&scanned);
        Ok(())
    }
}
