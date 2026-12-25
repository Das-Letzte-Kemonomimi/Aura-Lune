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
        let key = (facts.title_key.clone(), facts.primary_artist_key.clone());
        for (index, candidate) in buckets.get(&key).into_iter().flatten() {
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
pub(super) struct MissingRows {
    /// Each into the track of the moved file.
    pub(super) moved: Vec<TrackMerge>,
    /// `(track id, album id)`
    to_delete: Vec<(i64, Option<i64>)>,
    /// Some of `moved` share a new track, because not each of them has a new file.
    shared: bool,
    /// How many new tracks `moved` goes into.
    new_homes: usize,
}

impl MissingRows {
    /// Whether a row has no file of its own yet, so that one more look at the folders may help.
    fn lacks_files(&self) -> bool {
        self.shared || !self.to_delete.is_empty()
    }
}

/// Looks for the moved files of the vanished ones, and walks the folders once more if a row is left
/// without one: a file may have moved into a folder after it was walked. Sets `summary.cancelled`
/// when it was stopped; nothing may be deleted then.
pub(super) async fn find_moved(
    reader: &TagReader<'_>,
    roots: &[PathBuf],
    walk_dirs: &[PathBuf],
    statuses: &Arc<HashMap<i64, MissingKind>>,
    copies_away: &HashSet<i64>,
    summary: &mut RefreshSummary,
) -> Result<MissingRows, LibraryError> {
    let db = reader.db;
    let unavailable_before = summary.unavailable_kept;
    let rows = Arc::new(db.list_refresh_rows().await?);
    let gone = sort_missing(db, roots, &rows, statuses, copies_away, summary).await?;
    if !gone.lacks_files() {
        return Ok(gone);
    }
    look_again(reader, walk_dirs, summary).await?;
    if is_cancelled(reader.cancel.as_ref()) {
        summary.cancelled = true;
        return Ok(MissingRows::default());
    }
    let rows = Arc::new(db.list_refresh_rows().await?);
    summary.unavailable_kept = unavailable_before;
    sort_missing(db, roots, &rows, statuses, copies_away, summary).await
}

/// Walks the folders once more and adds the files that showed up since the first walk. Only those
/// are read, in a full refresh too.
async fn look_again(
    reader: &TagReader<'_>,
    walk_dirs: &[PathBuf],
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    let reader = TagReader {
        scanner: reader.scanner,
        db: reader.db,
        mode: RefreshMode::Quick,
        cancel: reader.cancel.clone(),
        reporter: reader.reporter,
    };
    let mut scan_state = LibraryScanner::load_scan_state(reader.db).await;
    // A file that cannot be read fails in both walks, but is one error.
    let errors_before = std::mem::take(&mut summary.errors);
    reader.read(&mut scan_state, walk_dirs, summary).await?;
    summary.errors = summary.errors.max(errors_before);
    Ok(())
}

/// Looks for the moved files of the vanished ones. A row without one is to be deleted, unless it
/// is among `copies_away`: its merged copy may still be there, so it counts as unavailable.
async fn sort_missing(
    db: &Database,
    roots: &[PathBuf],
    rows: &Arc<Vec<RefreshTrackRow>>,
    statuses: &Arc<HashMap<i64, MissingKind>>,
    copies_away: &HashSet<i64>,
    summary: &mut RefreshSummary,
) -> Result<MissingRows, LibraryError> {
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
    let mut sorted = MissingRows::default();
    if missing.is_empty() {
        return Ok(sorted);
    }
    let buckets = present_buckets(rows, statuses).await?;
    let facts: Vec<(i64, DedupeFacts)> = missing.iter().map(|r| (r.id, r.dedupe_facts())).collect();
    let (homes, shared) = find_new_homes(&facts, &buckets, rows, statuses);
    sorted.shared = shared;
    let taken: HashSet<i64> = homes.values().copied().collect();
    sorted.new_homes = taken.iter().filter(|id| !statuses.contains_key(id)).count();
    for row in &missing {
        match homes.get(&row.id) {
            Some(&keeper) => {
                sorted.moved.push(TrackMerge {
                    keeper_id: keeper,
                    dup_ids: vec![row.id],
                    alias_paths: Vec::new(),
                });
            }
            None if copies_away.contains(&row.id) => {
                info!(
                    "Kept missing track {}: its merged copy cannot be reached now",
                    row.id
                );
                summary.unavailable_kept += 1;
            }
            None => sorted.to_delete.push((row.id, row.album_id)),
        }
    }
    Ok(sorted)
}

/// Moves the plays of vanished files to their moved copies; deletes the rest.
pub(super) async fn relink_missing(
    db: &Database,
    missing: MissingRows,
    reporter: &Reporter,
    summary: &mut RefreshSummary,
) -> Result<(), LibraryError> {
    let MissingRows {
        moved,
        to_delete,
        new_homes,
        ..
    } = missing;
    let total = moved.len() + to_delete.len();
    if total == 0 {
        return Ok(());
    }
    for (done, batch) in moved.chunks(MERGES_PER_TRANSACTION).enumerate() {
        let done = done * MERGES_PER_TRANSACTION;
        report(reporter, RefreshPhase::Relinking, done, total);
        db.merge_tracks_batch(batch).await?;
        summary.relinked += batch.len();
    }
    summary.moved_files_read += new_homes;
    summary.missing_removed = db.delete_tracks_by_ids(&to_delete).await?;
    report(reporter, RefreshPhase::Relinking, total, total);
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
