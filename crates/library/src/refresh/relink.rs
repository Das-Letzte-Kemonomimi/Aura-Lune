//! Finds moved files again.

use super::duplicates::{Buckets, MERGES_PER_TRANSACTION, bucket_key, present_buckets};
use super::*;
use crate::file_check::check_again;
use crate::refresh::check::FileCheck;
use domain::library_dedupe::{DedupeFacts, is_relink_match};
use std::collections::HashMap;
use storage::{RefreshTrackRow, TrackMerge};

/// How unsure it is that `candidate` is the moved file of `missing`: the lower, the surer.
fn doubt(missing: &DedupeFacts, candidate: &DedupeFacts) -> [bool; 3] {
    let same_audio = missing.audio_md5.is_some() && candidate.audio_md5.is_some();
    let same_place = missing.format.eq_ignore_ascii_case(&candidate.format)
        && missing.disc_no == candidate.disc_no
        && missing.track_no == candidate.track_no;
    let same_name = !missing.file_stem.is_empty() && missing.file_stem == candidate.file_stem;
    // A match with an MD5 on both sides has equal ones.
    [!same_audio, !same_place, !same_name]
}

/// The new home of each missing row that has one: `missing id -> track id`. Also returns whether
/// some of them share a new row.
///
/// Rows added by this rescan (no status yet) are the likeliest homes of moved files. Each takes
/// one missing row first, or songs that are alike and moved together would share their plays.
/// A row left without one goes to a track that was known before, and if there is none, it shares
/// a new row: better than losing its plays and playlists.
fn find_new_homes(
    missing: &[(i64, DedupeFacts)],
    buckets: &Buckets,
    rows: &[RefreshTrackRow],
    statuses: &HashMap<i64, MissingKind>,
) -> (HashMap<i64, i64>, bool) {
    let mut to_new = Vec::new();
    let mut to_known = Vec::new();
    for (missing_id, facts) in missing {
        for (index, candidate) in buckets.get(&bucket_key(facts)).into_iter().flatten() {
            if !is_relink_match(facts, candidate) {
                continue;
            }
            let id = rows[*index].id;
            let pair = (doubt(facts, candidate), *missing_id, id);
            if statuses.contains_key(&id) {
                to_known.push(pair);
            } else {
                to_new.push(pair);
            }
        }
    }
    to_new.sort_unstable();
    to_known.sort_unstable();

    let mut homes = HashMap::new();
    let mut taken = HashSet::new();
    for &(_, missing_id, id) in &to_new {
        if !homes.contains_key(&missing_id) && taken.insert(id) {
            homes.insert(missing_id, id);
        }
    }
    for (_, missing_id, id) in to_known {
        homes.entry(missing_id).or_insert(id);
    }
    let with_own_home = homes.len();
    for (_, missing_id, id) in to_new {
        homes.entry(missing_id).or_insert(id);
    }
    let shared = homes.len() > with_own_home;
    (homes, shared)
}

/// Rows whose files are gone, by what is to become of them.
#[derive(Default)]
struct MissingRows {
    /// Each into the track of the moved file.
    moved: Vec<TrackMerge>,
    to_delete: Vec<i64>,
    /// Some of `moved` share a new track, because not each of them has a new file.
    shared: bool,
    /// How many new tracks `moved` goes into.
    new_homes: usize,
    /// Rows that stay, because their file or a merged copy of it may still be somewhere.
    unavailable: usize,
}

impl Refresh<'_> {
    /// Moves the plays of vanished files to their moved copies, and deletes the rows without one.
    pub(super) async fn settle_missing(
        &mut self,
        check: &FileCheck,
        walk_dirs: &[PathBuf],
    ) -> Result<(), LibraryError> {
        if !check.has_missing() {
            return Ok(());
        }
        let mut gone = self.sort_missing(check).await?;
        if gone.shared || !gone.to_delete.is_empty() {
            // A file may have moved into a folder after it was walked.
            self.look_again(walk_dirs).await?;
            if self.is_stopped() {
                return Ok(());
            }
            gone = self.sort_missing(check).await?;
        }
        self.summary.unavailable_kept += gone.unavailable;
        if !gone.moved.is_empty() {
            self.write_backup().await?;
        }
        self.relink_missing(gone).await
    }

    /// Walks the folders once more and adds the files that showed up since the first walk. Only
    /// those are read, in a full refresh too.
    async fn look_again(&mut self, walk_dirs: &[PathBuf]) -> Result<(), LibraryError> {
        let mut state = ScanState::load(self.db).await?;
        // A file that cannot be read fails in both walks, but is one error.
        let errors_before = std::mem::take(&mut self.summary.errors);
        self.read_folders(&mut state, walk_dirs, RefreshMode::Quick)
            .await?;
        self.summary.errors = self.summary.errors.max(errors_before);
        Ok(())
    }

    /// Looks for the moved files of the vanished ones. A row without one is to be deleted, unless
    /// its merged copy may still be there.
    async fn sort_missing(&self, check: &FileCheck) -> Result<MissingRows, LibraryError> {
        let rows = Arc::new(self.db.list_refresh_rows().await?);
        let suspects: Vec<&RefreshTrackRow> = rows
            .iter()
            .filter(|row| check.statuses.get(&row.id) == Some(&MissingKind::Missing))
            .collect();
        // At the path the row has now: it may have been renamed since the file check.
        let paths = suspects.iter().map(|row| row.path.clone()).collect();
        let kinds = check_again(self.db, &self.roots, paths).await?;
        let mut sorted = MissingRows::default();
        let mut missing: Vec<(i64, DedupeFacts)> = Vec::new();
        for (row, kind) in suspects.into_iter().zip(kinds) {
            match kind {
                MissingKind::Missing => missing.push((row.id, row.dedupe_facts())),
                MissingKind::Unavailable => sorted.unavailable += 1,
                MissingKind::Present => {}
            }
        }
        if missing.is_empty() {
            return Ok(sorted);
        }
        let buckets = present_buckets(&rows, check.without_file()).await?;
        let (homes, shared) = find_new_homes(&missing, &buckets, &rows, &check.statuses);
        sorted.shared = shared;
        let taken: HashSet<i64> = homes.values().copied().collect();
        sorted.new_homes = taken
            .iter()
            .filter(|id| !check.statuses.contains_key(id))
            .count();
        for (id, _) in missing {
            if let Some(&keeper_id) = homes.get(&id) {
                sorted.moved.push(TrackMerge {
                    keeper_id,
                    dup_ids: vec![id],
                    alias_paths: Vec::new(),
                });
            } else if check.copies_away.contains(&id) {
                info!("Kept missing track {id}: its merged copy cannot be reached now");
                sorted.unavailable += 1;
            } else {
                sorted.to_delete.push(id);
            }
        }
        Ok(sorted)
    }

    async fn relink_missing(&mut self, missing: MissingRows) -> Result<(), LibraryError> {
        let total = missing.moved.len() + missing.to_delete.len();
        if total == 0 {
            return Ok(());
        }
        for (done, batch) in missing.moved.chunks(MERGES_PER_TRANSACTION).enumerate() {
            self.report(
                RefreshPhase::Relinking,
                done * MERGES_PER_TRANSACTION,
                total,
            );
            self.db.merge_tracks_batch(batch).await?;
            self.summary.relinked += batch.len();
        }
        self.summary.moved_files_read += missing.new_homes;
        self.summary.missing_removed = self.db.delete_tracks_by_ids(&missing.to_delete).await?;
        self.report(RefreshPhase::Relinking, total, total);
        Ok(())
    }
}
