//! Finds moved files again and merges tracks that are the same file.

use super::*;

/// Enough to keep the merges of a large library quick, few enough to report progress and to stop.
const MERGES_PER_TRANSACTION: usize = 100;

/// Indexes into the refreshed rows with their facts, by title and artist.
type Buckets = HashMap<(String, String), Vec<(usize, DedupeFacts)>>;

/// Rows with files on disk (new rows from the rescan included), bucketed by title and artist.
async fn present_buckets(
    rows: &Arc<Vec<RefreshTrackRow>>,
    statuses: &Arc<HashMap<i64, MissingKind>>,
) -> Result<Buckets, LibraryError> {
    let (rows, statuses) = (rows.clone(), statuses.clone());
    // Normalises the title and artist of every track.
    Ok(tokio::task::spawn_blocking(move || {
        let mut buckets = Buckets::new();
        for (index, row) in rows.iter().enumerate() {
            let present = statuses
                .get(&row.id)
                .is_none_or(|k| *k == MissingKind::Present);
            if !present || !Path::new(&row.path).is_absolute() {
                continue;
            }
            let facts = row.dedupe_facts();
            if facts.title_key.is_empty() {
                continue;
            }
            buckets
                .entry((facts.title_key.clone(), facts.primary_artist_key.clone()))
                .or_default()
                .push((index, facts));
        }
        buckets
    })
    .await?)
}

/// Moves the plays of vanished files to their moved copies; deletes the rest.
pub(super) async fn relink_missing(
    db: &Database,
    roots: &[PathBuf],
    rows: &Arc<Vec<RefreshTrackRow>>,
    statuses: &Arc<HashMap<i64, MissingKind>>,
    reporter: &Reporter,
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    let suspects: Vec<&RefreshTrackRow> = rows
        .iter()
        .filter(|r| statuses.get(&r.id) == Some(&MissingKind::Missing))
        .collect();
    // At the path the row has now: it may have been renamed since the file check.
    let paths = suspects.iter().map(|r| r.path.clone()).collect();
    let kinds = check_again(db, roots, paths).await?;
    summary.unavailable_kept += kinds
        .iter()
        .filter(|k| **k == MissingKind::Unavailable)
        .count();
    let missing: Vec<&RefreshTrackRow> = suspects
        .into_iter()
        .zip(kinds)
        .filter_map(|(row, kind)| (kind == MissingKind::Missing).then_some(row))
        .collect();
    if missing.is_empty() {
        return Ok(());
    }
    let buckets = present_buckets(rows, statuses).await?;
    let mut to_delete = Vec::new();
    let mut moved = Vec::new();
    for row in &missing {
        let facts = row.dedupe_facts();
        let key = (facts.title_key.clone(), facts.primary_artist_key.clone());
        // Rows added by this rescan (no status yet) are the likeliest new home of a moved file.
        let target = buckets
            .get(&key)
            .into_iter()
            .flatten()
            .filter(|(_, candidate)| is_relink_match(&facts, candidate))
            .map(|(index, _)| rows[*index].id)
            .min_by_key(|id| (statuses.contains_key(id), *id));
        match target {
            Some(keeper) => {
                moved.push(TrackMerge {
                    keeper_id: keeper,
                    dup_ids: vec![row.id],
                    alias_paths: Vec::new(),
                });
            }
            None => to_delete.push((row.id, row.album_id)),
        }
    }
    for (done, batch) in moved.chunks(MERGES_PER_TRANSACTION).enumerate() {
        let done = done * MERGES_PER_TRANSACTION;
        report(reporter, RefreshPhase::Relinking, done, missing.len());
        db.merge_tracks_batch(batch).await?;
        summary.relinked += batch.len();
    }
    summary.missing_removed = db.delete_tracks_by_ids(&to_delete).await?;
    report(
        reporter,
        RefreshPhase::Relinking,
        missing.len(),
        missing.len(),
    );
    Ok(())
}

/// Merges provably identical copies into one track; the merged copies become aliases.
pub(super) async fn merge_duplicates(
    db: &Database,
    rows: &Arc<Vec<RefreshTrackRow>>,
    statuses: &Arc<HashMap<i64, MissingKind>>,
    cancel: Option<&AtomicBool>,
    reporter: &Reporter,
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    let buckets = present_buckets(rows, statuses).await?;
    let mut merges = Vec::new();
    for members in buckets.values().filter(|members| members.len() > 1) {
        let mut clusters: Vec<Vec<usize>> = Vec::new();
        for (idx, (_, facts)) in members.iter().enumerate() {
            match clusters
                .iter_mut()
                .find(|c| is_identical(&members[c[0]].1, facts))
            {
                Some(cluster) => cluster.push(idx),
                None => clusters.push(vec![idx]),
            }
        }
        summary.possible_duplicates += clusters.len() - 1;
        for cluster in clusters.iter().filter(|c| c.len() > 1) {
            let keeper_facts: Vec<KeeperFacts> = cluster
                .iter()
                .map(|&idx| {
                    let row = &rows[members[idx].0];
                    KeeperFacts {
                        id: row.id,
                        file_exists: true,
                        bit_depth: row.bit_depth,
                        sample_rate: row.sample_rate,
                        format: row.format.clone(),
                        file_size: row.file_size,
                    }
                })
                .collect();
            let keeper = keeper_facts[pick_keeper(&keeper_facts)].id;
            let copies: Vec<&RefreshTrackRow> = cluster
                .iter()
                .map(|&idx| &rows[members[idx].0])
                .filter(|row| row.id != keeper)
                .collect();
            let ids: Vec<i64> = copies.iter().map(|r| r.id).collect();
            let paths: Vec<String> = copies.iter().map(|r| r.path.clone()).collect();
            merges.push(TrackMerge {
                keeper_id: keeper,
                dup_ids: ids,
                alias_paths: paths,
            });
        }
    }
    let total = merges.len();
    for (done, batch) in merges.chunks(MERGES_PER_TRANSACTION).enumerate() {
        if cancel.is_some_and(|c| c.load(Ordering::Acquire)) {
            summary.cancelled = true;
            break;
        }
        let done = done * MERGES_PER_TRANSACTION;
        report(reporter, RefreshPhase::MergingDuplicates, done, total);
        summary.duplicates_merged += db.merge_tracks_batch(batch).await?.merged;
    }
    report(reporter, RefreshPhase::MergingDuplicates, total, total);
    Ok(())
}
