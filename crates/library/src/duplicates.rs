//! Finding songs that are in the library more than once, and merging the copies the listener chose.

use crate::LibraryError;
use crate::file_check::check_again;
use crate::refresh::{
    Buckets, MERGES_PER_TRANSACTION, RefreshPhase, RefreshProgress, bucket_key, present_buckets,
};
use crate::scan_options::is_set;
use domain::album_grouping::UNKNOWN_ARTIST;
use domain::artist_credit::artist_match_key;
use domain::library_dedupe::{
    DedupeFacts, DuplicateKind, DuplicateSet, MissingKind, sort_duplicates,
};
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use storage::{Database, RefreshTrackRow, TrackMerge};
use tracing::{info, warn};

/// One file of a song that is there more than once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DuplicateFile {
    pub id: i64,
    pub path: String,
    pub album: Option<String>,
    pub duration_ms: i64,
    pub format: String,
    pub sample_rate: i64,
    pub bit_depth: Option<i64>,
    pub file_size: i64,
}

/// A song with all its files, the best one first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DuplicateGroup {
    pub kind: DuplicateKind,
    pub title: String,
    pub artist: String,
    pub files: Vec<DuplicateFile>,
}

/// The track to keep of a song, and the ones to merge into it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct SongMerge {
    pub keeper_id: i64,
    pub dup_ids: Vec<i64>,
}

/// What [`merge_duplicates`] did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct DuplicateMergeSummary {
    /// The copies that are now part of another track.
    pub merged: Vec<i64>,
    /// Tracks to keep whose song was left alone: a file is gone, or the library has changed.
    pub skipped: Vec<i64>,
    pub cancelled: bool,
}

/// The sets worth showing of files with the same title and artist. Without an artist the title says
/// too little ("Track 1"), so only identical files count.
pub(crate) fn listed_duplicates(facts: &[DedupeFacts]) -> Vec<DuplicateSet> {
    let mut sets = sort_duplicates(facts);
    let artist = facts.first().map_or("", |f| f.primary_artist_key.as_str());
    if artist.is_empty() || artist == artist_match_key(UNKNOWN_ARTIST) {
        sets.retain(|set| set.kind == DuplicateKind::Identical);
    }
    sets
}

fn file_of(row: &RefreshTrackRow) -> DuplicateFile {
    DuplicateFile {
        id: row.id,
        path: row.path.clone(),
        album: row.album_title.clone(),
        duration_ms: row.duration_ms,
        format: row.format.clone(),
        sample_rate: row.sample_rate,
        bit_depth: row.bit_depth,
        file_size: row.file_size,
    }
}

fn groups_of(rows: &[RefreshTrackRow], buckets: Buckets) -> Vec<DuplicateGroup> {
    let mut buckets: Vec<_> = buckets.into_iter().filter(|(_, m)| m.len() > 1).collect();
    buckets.sort_unstable_by(|((title_a, artist_a), _), ((title_b, artist_b), _)| {
        (artist_a, title_a).cmp(&(artist_b, title_b))
    });
    let mut groups = Vec::new();
    for (_, members) in buckets {
        let (indexes, facts): (Vec<usize>, Vec<DedupeFacts>) = members.into_iter().unzip();
        for set in listed_duplicates(&facts) {
            let mut files: Vec<&RefreshTrackRow> =
                set.members.iter().map(|m| &rows[indexes[*m]]).collect();
            files.sort_by_cached_key(|row| Reverse(row.keeper_facts().quality()));
            groups.push(DuplicateGroup {
                kind: set.kind,
                title: files[0].title.clone(),
                artist: files[0].artist.clone(),
                files: files.into_iter().map(file_of).collect(),
            });
        }
    }
    groups
}

/// Every song that is in the library more than once, by artist and title.
pub async fn find_duplicates(db: &Database) -> Result<Vec<DuplicateGroup>, LibraryError> {
    let rows = Arc::new(db.list_refresh_rows().await?);
    let buckets = present_buckets(&rows, HashSet::new()).await?;
    Ok(tokio::task::spawn_blocking(move || groups_of(&rows, buckets)).await?)
}

/// The songs of `wanted` that still are what the listener saw: every track is there, they share
/// title and artist, and none was named before. The ids to keep of the others go to `skipped`.
fn still_valid(
    rows: Vec<RefreshTrackRow>,
    wanted: Vec<SongMerge>,
    skipped: &mut Vec<i64>,
) -> Vec<(SongMerge, HashMap<i64, String>)> {
    let named: HashSet<i64> = wanted
        .iter()
        .flat_map(|song| song.dup_ids.iter().chain([&song.keeper_id]))
        .copied()
        .collect();
    let mut free: HashMap<i64, RefreshTrackRow> = rows
        .into_iter()
        .filter(|row| named.contains(&row.id))
        .map(|row| (row.id, row))
        .collect();
    let mut valid = Vec::new();
    for song in wanted {
        let ids = || song.dup_ids.iter().chain([&song.keeper_id]);
        // Taken out, so that a track named twice is missing the second time.
        let tracks: Vec<RefreshTrackRow> = ids().filter_map(|id| free.remove(id)).collect();
        let key = tracks.first().map(|row| bucket_key(&row.dedupe_facts()));
        let same_song = tracks
            .iter()
            .all(|row| Some(bucket_key(&row.dedupe_facts())) == key);
        if song.dup_ids.is_empty() || tracks.len() != ids().count() || !same_song {
            skipped.push(song.keeper_id);
            continue;
        }
        let paths = tracks.into_iter().map(|row| (row.id, row.path)).collect();
        valid.push((song, paths));
    }
    valid
}

/// The merges of a batch whose file to keep is there. Copies whose files are gone for good leave no
/// path behind.
async fn merges_of(
    db: &Database,
    roots: &[PathBuf],
    batch: &[(SongMerge, HashMap<i64, String>)],
    skipped: &mut Vec<i64>,
) -> Result<Vec<TrackMerge>, LibraryError> {
    let paths: Vec<String> = batch
        .iter()
        .flat_map(|(_, paths)| paths.values().cloned())
        .collect();
    let kinds = check_again(db, roots, paths.clone()).await?;
    let kinds: HashMap<String, MissingKind> = paths.into_iter().zip(kinds).collect();
    let mut merges = Vec::new();
    for (song, paths) in batch {
        if kinds[&paths[&song.keeper_id]] != MissingKind::Present {
            skipped.push(song.keeper_id);
            continue;
        }
        let copies = song.dup_ids.iter().map(|id| &paths[id]);
        merges.push(TrackMerge {
            keeper_id: song.keeper_id,
            dup_ids: song.dup_ids.clone(),
            alias_paths: copies
                .filter(|path| kinds[*path] != MissingKind::Missing)
                .cloned()
                .collect(),
        });
    }
    Ok(merges)
}

/// Merges the copies of each song into the track to keep, which gets their plays, playlists,
/// ratings and bookmarks. The files stay on disk, and scans leave them out from then on.
///
/// `backup_path` receives a copy of the database first. What was merged before a stop or a failure
/// stays merged.
pub async fn merge_duplicates(
    db: &Database,
    roots: &[PathBuf],
    songs: Vec<SongMerge>,
    backup_path: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(RefreshProgress),
) -> Result<DuplicateMergeSummary, LibraryError> {
    let report = |phase, processed, total| {
        progress(RefreshProgress {
            phase,
            processed,
            total,
        });
    };
    report(RefreshPhase::Preparing, 0, 0);
    let mut summary = DuplicateMergeSummary::default();
    let rows = db.list_refresh_rows().await?;
    let (valid, skipped) = tokio::task::spawn_blocking(move || {
        let mut skipped = Vec::new();
        (still_valid(rows, songs, &mut skipped), skipped)
    })
    .await?;
    summary.skipped = skipped;
    if valid.is_empty() {
        return Ok(summary);
    }
    db.library_backup_into(backup_path).await?;
    let result = merge_batches(db, roots, &valid, cancel, &report, &mut summary).await;
    if !summary.merged.is_empty() {
        report(RefreshPhase::GroupingAlbums, 0, 0);
        if let Err(err) = db.reconcile_library().await {
            warn!("Library regrouping failed: {err}");
        }
    }
    info!(
        "Merged {} duplicates, skipped {} songs",
        summary.merged.len(),
        summary.skipped.len()
    );
    result.map(|()| summary)
}

async fn merge_batches(
    db: &Database,
    roots: &[PathBuf],
    songs: &[(SongMerge, HashMap<i64, String>)],
    cancel: &AtomicBool,
    report: &impl Fn(RefreshPhase, usize, usize),
    summary: &mut DuplicateMergeSummary,
) -> Result<(), LibraryError> {
    for (number, batch) in songs.chunks(MERGES_PER_TRANSACTION).enumerate() {
        if is_set(Some(cancel)) {
            summary.cancelled = true;
            return Ok(());
        }
        let done = number * MERGES_PER_TRANSACTION;
        report(RefreshPhase::MergingDuplicates, done, songs.len());
        let merges = merges_of(db, roots, batch, &mut summary.skipped).await?;
        db.merge_tracks_batch(&merges).await?;
        let merged = merges.into_iter().flat_map(|merge| merge.dup_ids);
        summary.merged.extend(merged);
    }
    report(RefreshPhase::MergingDuplicates, songs.len(), songs.len());
    Ok(())
}
