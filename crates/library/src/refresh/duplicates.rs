//! Merges tracks that are the same file.

use super::*;
use crate::refresh::check::FileCheck;
use domain::library_dedupe::{DedupeFacts, KeeperFacts, is_identical, pick_keeper};
use std::collections::HashMap;
use storage::{RefreshTrackRow, TrackMerge};

/// Enough to keep the merges of a large library quick, few enough to report progress and to stop.
pub(super) const MERGES_PER_TRANSACTION: usize = 100;

/// Indexes into the refreshed rows with their facts, by title and artist.
pub(super) type Buckets = HashMap<(String, String), Vec<(usize, DedupeFacts)>>;

pub(super) fn bucket_key(facts: &DedupeFacts) -> (String, String) {
    (facts.title_key.clone(), facts.primary_artist_key.clone())
}

/// Rows with files on disk (new rows from the rescan included), bucketed by title and artist.
/// `without_file` are the rows to leave out.
pub(super) async fn present_buckets(
    rows: &Arc<Vec<RefreshTrackRow>>,
    without_file: HashSet<i64>,
) -> Result<Buckets, LibraryError> {
    let rows = rows.clone();
    // Normalises the title and artist of every track.
    Ok(tokio::task::spawn_blocking(move || {
        let mut buckets = Buckets::new();
        for (index, row) in rows.iter().enumerate() {
            if without_file.contains(&row.id) || !Path::new(&row.path).is_absolute() {
                continue;
            }
            let facts = row.dedupe_facts();
            if !facts.title_key.is_empty() {
                let bucket = buckets.entry(bucket_key(&facts)).or_default();
                bucket.push((index, facts));
            }
        }
        buckets
    })
    .await?)
}

/// The merge of some rows that are the same file: the best copy keeps its row.
fn merge_of(rows: &[&RefreshTrackRow]) -> TrackMerge {
    let facts: Vec<KeeperFacts> = rows
        .iter()
        .map(|row| KeeperFacts {
            id: row.id,
            file_exists: true,
            bit_depth: row.bit_depth,
            sample_rate: row.sample_rate,
            format: row.format.clone(),
            file_size: row.file_size,
        })
        .collect();
    let keeper_id = facts[pick_keeper(&facts)].id;
    let copies = rows.iter().filter(|row| row.id != keeper_id);
    let (dup_ids, alias_paths) = copies.map(|row| (row.id, row.path.clone())).unzip();
    TrackMerge {
        keeper_id,
        dup_ids,
        alias_paths,
    }
}

impl Refresh<'_> {
    /// Merges provably identical copies into one track; the merged copies become aliases.
    pub(super) async fn merge_duplicates(&mut self, check: &FileCheck) -> Result<(), LibraryError> {
        // Read after the tags and the moves: they may have changed any row.
        let rows = Arc::new(self.db.list_refresh_rows().await?);
        let buckets = present_buckets(&rows, check.without_file()).await?;
        let mut merges = Vec::new();
        for members in buckets.values().filter(|members| members.len() > 1) {
            let mut clusters: Vec<Vec<&(usize, DedupeFacts)>> = Vec::new();
            for member in members {
                let same = |cluster: &&mut Vec<&(usize, DedupeFacts)>| {
                    is_identical(&cluster[0].1, &member.1)
                };
                match clusters.iter_mut().find(same) {
                    Some(cluster) => cluster.push(member),
                    None => clusters.push(vec![member]),
                }
            }
            self.summary.possible_duplicates += clusters.len() - 1;
            for cluster in clusters.iter().filter(|cluster| cluster.len() > 1) {
                let copies: Vec<&RefreshTrackRow> =
                    cluster.iter().map(|(index, _)| &rows[*index]).collect();
                merges.push(merge_of(&copies));
            }
        }
        let total = merges.len();
        for (done, batch) in merges.chunks(MERGES_PER_TRANSACTION).enumerate() {
            if self.is_stopped() {
                break;
            }
            let done = done * MERGES_PER_TRANSACTION;
            self.report(RefreshPhase::MergingDuplicates, done, total);
            self.summary.duplicates_merged += self.db.merge_tracks_batch(batch).await?.merged;
        }
        self.report(RefreshPhase::MergingDuplicates, total, total);
        Ok(())
    }
}
