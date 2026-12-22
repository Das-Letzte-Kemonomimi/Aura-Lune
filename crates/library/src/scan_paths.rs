//! Scanning an explicit list of files and folders (drag and drop, the file picker, URL imports).

use crate::cover_finder::ScanContext;
use crate::scan_options::ScanOptions;
use crate::tag_reader::read_track_file_cached;
use crate::walk::unix_seconds;
use crate::{LibraryError, LibraryScanner, ScanSummary};
use std::fs;
use std::path::Path;
use std::sync::Arc;
use storage::Database;
use tracing::{debug, warn};

impl LibraryScanner {
    /// Scans a list of paths (files and/or directories), e.g. from drag and drop or the file picker.
    pub async fn scan_paths(
        &self,
        paths: &[impl AsRef<Path>],
        db: &Database,
    ) -> Result<ScanSummary, LibraryError> {
        self.scan_paths_with_options(paths, db, &ScanOptions::default())
            .await
    }

    /// [`Self::scan_paths`] with explicit [`ScanOptions`] (applied to the directories).
    pub async fn scan_paths_with_options(
        &self,
        paths: &[impl AsRef<Path>],
        db: &Database,
        options: &ScanOptions,
    ) -> Result<ScanSummary, LibraryError> {
        let (summary, _touched) = self.scan_paths_detailed(paths, db, options).await?;
        Ok(summary)
    }

    /// Scans `paths` and returns both the summary and IDs of inserted/updated tracks.
    pub async fn scan_paths_detailed(
        &self,
        paths: &[impl AsRef<Path>],
        db: &Database,
        options: &ScanOptions,
    ) -> Result<(ScanSummary, Vec<i64>), LibraryError> {
        let mut summary = ScanSummary::default();
        let mut state = Self::load_scan_state(db).await;
        for p in paths {
            if options
                .cancel
                .as_ref()
                .is_some_and(|c| c.load(std::sync::atomic::Ordering::Acquire))
            {
                summary.cancelled = true;
                break;
            }
            let path = p.as_ref();
            if path.is_dir() {
                let s = self
                    .scan_directory_with_state(path, db, &mut state, options)
                    .await?;
                summary.add(&s);
                continue;
            }
            if !path.is_file() || !Self::is_supported_audio_extension(path) {
                continue;
            }
            summary.total_files_found += 1;
            let path_str = match path.canonicalize() {
                Ok(cp) => domain::paths::strip_verbatim_prefix(cp)
                    .display()
                    .to_string(),
                Err(_) => path.display().to_string(),
            };
            if state.aliases.contains_key(&path_str) {
                summary.skipped_unchanged += 1;
                continue;
            }
            let metadata = match fs::metadata(path) {
                Ok(m) => m,
                Err(e) => {
                    warn!(
                        "Failed to read metadata of file {}: {:?}",
                        path.display(),
                        e
                    );
                    summary.errors += 1;
                    continue;
                }
            };
            let file_size = metadata.len() as i64;
            let modified_time = unix_seconds(metadata.modified());

            // Individual dropped/picked files are always re-indexed so tag updates on
            // disk take effect even when file size and 1-second mtime match.
            match self
                .extract_and_save_track(
                    path,
                    &path_str,
                    file_size,
                    modified_time,
                    &state.context,
                    db,
                )
                .await
            {
                Ok(track_id) => {
                    state.touched_track_ids.push(track_id);
                    summary.new_or_updated_tracks += 1;
                    debug!("Indexed: {}", path.display());
                }
                Err(err) => {
                    warn!("Failed to read tags from {}: {:?}", path.display(), err);
                    summary.errors += 1;
                }
            }
        }
        Ok((summary, state.touched_track_ids))
    }

    /// Extracts tags and the cover (in `spawn_blocking`), then writes the entities atomically.
    async fn extract_and_save_track(
        &self,
        file_path: &Path,
        canonical_path: &str,
        file_size: i64,
        modified_time: i64,
        ctx: &Arc<ScanContext>,
        db: &Database,
    ) -> Result<i64, LibraryError> {
        let cache_dir = self.cache_dir.clone();
        let file_path = file_path.to_path_buf();
        let canonical_path = canonical_path.to_string();
        let ctx = ctx.clone();
        let parsed = tokio::task::spawn_blocking(move || {
            read_track_file_cached(
                &cache_dir,
                &file_path,
                &canonical_path,
                file_size,
                modified_time,
                None,
                &ctx,
            )
        })
        .await??;

        let track_id = db
            .save_scanned_track(
                &parsed.record,
                &parsed.album_title,
                &parsed.album_artist,
                parsed.year,
                parsed.cover_path.as_deref(),
                parsed.release_mbid.as_deref(),
            )
            .await?;
        Ok(track_id)
    }
}
