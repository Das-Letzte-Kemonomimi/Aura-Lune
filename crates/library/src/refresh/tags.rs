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
            summary.errors += scanned.errors;
            if scanned.cancelled {
                summary.cancelled = true;
                break;
            }
        }
        Ok(())
    }
}

pub(super) fn dedupe_facts(row: &RefreshTrackRow) -> DedupeFacts {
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
