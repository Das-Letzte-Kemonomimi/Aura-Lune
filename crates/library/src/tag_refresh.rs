//! Re-reads tag metadata for rows written by an older scanner.

use crate::cover_finder::EmbeddedCover;
use crate::tag_reader::extract_track_year;
use crate::worker_pool::{SCAN_DB_BATCH_SIZE, run_blocking_worker_pool};
use crate::{LibraryError, LibraryScanner};
use domain::genre::join_genres;
use lofty::config::ParseOptions;
use lofty::file::TaggedFileExt;
use lofty::probe::Probe;
use lofty::tag::ItemKey;
use std::path::Path;
use storage::{CURRENT_TAG_VERSION, Database, RefreshedTags};
use tokio::sync::mpsc;
use tracing::info;

impl LibraryScanner {
    /// Re-reads tag metadata (genre, year, composer, picture) for existing library rows whose
    /// `tag_version` predates [`CURRENT_TAG_VERSION`], without requiring a manual folder rescan.
    pub async fn refresh_outdated_tags(&self, db: &Database) -> Result<usize, LibraryError> {
        let pending = db
            .list_tracks_needing_tag_refresh(CURRENT_TAG_VERSION)
            .await?;
        if pending.is_empty() {
            return Ok(0);
        }

        info!(
            "Refreshing outdated tag metadata (genre, year, composer, picture) for {} existing library tracks",
            pending.len()
        );

        let (tx, rx) = mpsc::channel::<RefreshedTags>(SCAN_DB_BATCH_SIZE * 2);

        let producer = run_blocking_worker_pool(
            pending,
            |(track_id, path_str)| {
                let path = Path::new(&path_str);
                if !path.is_file() {
                    return None;
                }
                let opts = ParseOptions::new()
                    .read_cover_art(true)
                    .read_properties(false);
                let probe = Probe::open(path).ok()?;
                let tagged_file = probe.options(opts).read().ok()?;
                let tag = tagged_file
                    .primary_tag()
                    .or_else(|| tagged_file.first_tag());
                Some(RefreshedTags {
                    track_id,
                    genre: tag.and_then(|t| join_genres(t.get_strings(ItemKey::Genre))),
                    year: extract_track_year(tag),
                    composer: tag.and_then(|t| join_genres(t.get_strings(ItemKey::Composer))),
                    cover_hash: EmbeddedCover::of(tag).map(|cover| cover.short_hash()),
                    tag_version: CURRENT_TAG_VERSION,
                })
            },
            tx,
        );

        let writer = async {
            // Owned here so that a failed write drops it, which unblocks the tag readers.
            let mut rx = rx;
            let mut batch: Vec<RefreshedTags> = Vec::with_capacity(SCAN_DB_BATCH_SIZE);
            let mut total_updated = 0usize;
            while let Some(update) = rx.recv().await {
                batch.push(update);
                if batch.len() >= SCAN_DB_BATCH_SIZE {
                    total_updated += db.update_track_tags_batch(&batch).await?;
                    batch.clear();
                }
            }
            if !batch.is_empty() {
                total_updated += db.update_track_tags_batch(&batch).await?;
            }
            Ok::<usize, LibraryError>(total_updated)
        };

        let ((), write_res) = tokio::join!(producer, writer);
        let updated = write_res?;
        info!("Refreshed tag metadata for {} library tracks", updated);
        Ok(updated)
    }
}
