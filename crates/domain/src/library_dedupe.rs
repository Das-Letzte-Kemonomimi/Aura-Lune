//! Duplicate, relink and missing-file rules for the library refresh.
//!
//! Everything here is a pure decision over facts the caller loaded: the file system is reached
//! only through the `exists` closure passed to [`classify_missing`].

use crate::paths::is_inside;
use serde::Serialize;
use std::cmp::Reverse;
use std::path::{Component, Path, PathBuf};

/// Largest duration difference for two files to count as the same recording.
pub const IDENTICAL_MAX_DURATION_DELTA_MS: i64 = 1_000;

/// Largest duration difference for a missing row to be re-linked to a present file.
pub const RELINK_MAX_DURATION_DELTA_MS: i64 = 2_000;

/// What the refresh knows about one track row when comparing it with another.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DedupeFacts {
    /// FLAC STREAMINFO audio MD5 (hex), `None` when unknown or not FLAC.
    pub audio_md5: Option<String>,
    pub title_key: String,
    pub primary_artist_key: String,
    pub album_key: String,
    pub disc_no: Option<i64>,
    pub track_no: Option<i64>,
    pub duration_ms: i64,
    pub format: String,
    pub sample_rate: i64,
    pub channels: i64,
    /// File name without extension, casefolded.
    pub file_stem: String,
}

fn optional_numbers_agree(a: Option<i64>, b: Option<i64>) -> bool {
    a.zip(b).is_none_or(|(a, b)| a == b)
}

/// Both sides carry an audio MD5: `Some(equal)`. Otherwise `None`.
fn md5_verdict(a: &DedupeFacts, b: &DedupeFacts) -> Option<bool> {
    let (a, b) = a.audio_md5.as_ref().zip(b.audio_md5.as_ref())?;
    Some(a.eq_ignore_ascii_case(b))
}

/// Whether two rows hold the same recording and may be merged into one record.
///
/// Equal audio MD5 decides `true`, different MD5 decides `false` (remasters, edits). Without MD5
/// on both sides every metadata fact must match strictly.
pub fn is_identical(a: &DedupeFacts, b: &DedupeFacts) -> bool {
    if let Some(verdict) = md5_verdict(a, b) {
        return verdict;
    }
    !a.title_key.is_empty()
        && a.title_key == b.title_key
        && a.primary_artist_key == b.primary_artist_key
        && a.album_key == b.album_key
        && optional_numbers_agree(a.disc_no, b.disc_no)
        && optional_numbers_agree(a.track_no, b.track_no)
        && (a.duration_ms - b.duration_ms).abs() <= IDENTICAL_MAX_DURATION_DELTA_MS
        && a.format.eq_ignore_ascii_case(&b.format)
        && a.sample_rate == b.sample_rate
        && a.channels == b.channels
}

/// Whether a row whose file is missing is an older copy of `candidate` (moved or renamed).
pub fn is_relink_match(missing: &DedupeFacts, candidate: &DedupeFacts) -> bool {
    if let Some(verdict) = md5_verdict(missing, candidate) {
        return verdict;
    }
    !missing.title_key.is_empty()
        && missing.title_key == candidate.title_key
        && missing.primary_artist_key == candidate.primary_artist_key
        && (missing.duration_ms - candidate.duration_ms).abs() <= RELINK_MAX_DURATION_DELTA_MS
        && (missing.album_key == candidate.album_key
            || (!missing.file_stem.is_empty() && missing.file_stem == candidate.file_stem))
}

/// What decides which of several identical rows survives a merge.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct KeeperFacts {
    pub id: i64,
    pub file_exists: bool,
    pub bit_depth: Option<i64>,
    pub sample_rate: i64,
    pub format: String,
    pub file_size: i64,
}

/// Formats that are lossless by definition (`m4a` is left out: it may be AAC).
fn is_lossless_format(format: &str) -> bool {
    matches!(
        format.to_ascii_lowercase().as_str(),
        "flac" | "wav" | "aiff" | "aif" | "ape" | "wv" | "dsf" | "dff" | "tta"
    )
}

impl KeeperFacts {
    /// Orders copies of a song, the best one highest: existing file, then lossless format, higher
    /// bit depth, higher sample rate, larger file, and finally the lower (older) id.
    pub fn quality(&self) -> impl Ord + use<> {
        (
            self.file_exists,
            is_lossless_format(&self.format),
            self.bit_depth.unwrap_or(0),
            self.sample_rate,
            self.file_size,
            Reverse(self.id),
        )
    }
}

/// Index of the row to keep, by [`KeeperFacts::quality`]. Returns `0` for an empty slice.
pub fn pick_keeper(candidates: &[KeeperFacts]) -> usize {
    candidates
        .iter()
        .enumerate()
        .max_by_key(|(_, row)| row.quality())
        .map_or(0, |(idx, _)| idx)
}

/// How sure it is that some files with the same title and artist are the same song.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DuplicateKind {
    /// The same recording in the same format.
    Identical,
    /// The same song of the same album, in another format or quality.
    Versions,
    /// Another album or length: a live version, a remix or a compilation.
    Uncertain,
}

/// Files that may be the same song: indexes into the facts given to [`sort_duplicates`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DuplicateSet {
    pub kind: DuplicateKind,
    pub members: Vec<usize>,
}

fn same_place(a: &DedupeFacts, b: &DedupeFacts) -> bool {
    a.album_key == b.album_key
        && optional_numbers_agree(a.disc_no, b.disc_no)
        && optional_numbers_agree(a.track_no, b.track_no)
        && (a.duration_ms - b.duration_ms).abs() <= RELINK_MAX_DURATION_DELTA_MS
}

fn all_pairs(members: &[&DedupeFacts], holds: fn(&DedupeFacts, &DedupeFacts) -> bool) -> bool {
    members
        .iter()
        .enumerate()
        .all(|(index, a)| members[index + 1..].iter().all(|b| holds(a, b)))
}

fn duplicate_set(facts: &[DedupeFacts], members: Vec<usize>) -> Option<DuplicateSet> {
    if members.len() < 2 {
        return None;
    }
    let rows: Vec<&DedupeFacts> = members.iter().map(|index| &facts[*index]).collect();
    let kind = if all_pairs(&rows, is_identical) {
        DuplicateKind::Identical
    } else if all_pairs(&rows, same_place) {
        DuplicateKind::Versions
    } else {
        DuplicateKind::Uncertain
    };
    Some(DuplicateSet { kind, members })
}

/// Sorts files with the same title and artist into sets of possible duplicates.
///
/// Files of one album with about the same length belong together. Of the rest, two or more make one
/// uncertain set; a single one is no duplicate (the live version next to two copies of the song).
pub fn sort_duplicates(facts: &[DedupeFacts]) -> Vec<DuplicateSet> {
    let mut order: Vec<usize> = (0..facts.len()).collect();
    order.sort_by_key(|index| (&facts[*index].album_key, facts[*index].duration_ms));
    let mut runs: Vec<Vec<usize>> = Vec::new();
    for index in order {
        let (row, run) = (&facts[index], runs.last_mut());
        match run {
            Some(run)
                if facts[run[0]].album_key == row.album_key
                    && row.duration_ms - facts[run[0]].duration_ms
                        <= RELINK_MAX_DURATION_DELTA_MS =>
            {
                run.push(index);
            }
            _ => runs.push(vec![index]),
        }
    }
    let (single, several): (Vec<_>, Vec<_>) = runs.into_iter().partition(|run| run.len() == 1);
    several
        .into_iter()
        .chain([single.concat()])
        .filter_map(|members| duplicate_set(facts, members))
        .collect()
}

/// Where a track row's file stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MissingKind {
    /// The file exists.
    Present,
    /// The file is gone although its drive or library folder is there.
    Missing,
    /// The file's drive or library folder is not there (unmounted): keep the row.
    Unavailable,
}

/// How many normal path components below `/` identify the drive or library folder of a path
/// outside any stored root: `/run/media/<user>/<drive>`, `/media/<user>/<drive>`, `/mnt/<drive>`,
/// otherwise three (`/home/<user>/Music`).
fn default_anchor_depth(path: &Path) -> usize {
    let mut normals = path.components().filter_map(|c| match c {
        Component::Normal(s) => s.to_str(),
        _ => None,
    });
    match (normals.next(), normals.next()) {
        (Some("run"), Some("media")) => 4,
        (Some("media"), _) => 3,
        (Some("mnt"), _) => 2,
        _ => 3,
    }
}

/// The folder whose existence proves a path's drive is mounted: the longest stored library root
/// that contains the path, else the first few components of the path (never the file itself).
pub fn missing_anchor(path: &Path, roots: &[PathBuf]) -> PathBuf {
    if let Some(root) = roots
        .iter()
        .filter(|r| is_inside(path, r) && path != r.as_path())
        .max_by_key(|r| r.components().count())
    {
        return root.clone();
    }
    let is_name = |part: &Component<'_>| matches!(part, Component::Normal(_));
    let names = path.components().filter(is_name).count();
    let depth = default_anchor_depth(path).min(names.saturating_sub(1));
    let mut anchor = path;
    for _ in depth..names {
        anchor = anchor.parent().unwrap_or(anchor);
    }
    anchor.to_path_buf()
}

/// Classifies a stored track path. Relative paths and URLs are never reported missing.
pub fn classify_missing(
    path: &Path,
    roots: &[PathBuf],
    exists: impl Fn(&Path) -> bool,
) -> MissingKind {
    if !path.has_root() || exists(path) {
        return MissingKind::Present;
    }
    if exists(&missing_anchor(path, roots)) {
        MissingKind::Missing
    } else {
        MissingKind::Unavailable
    }
}

/// The song among `candidates` that a backup made on another computer means by `wanted`, by its
/// tags alone. Paths are compared by the caller, as an equal path needs no further proof.
///
/// Equal audio MD5 decides at once. Otherwise title, artist and length must agree; album, track
/// number and file name only narrow several candidates down. Returns `None` when more than one
/// recording is left: attaching plays to the wrong song is worse than leaving them waiting.
pub fn pick_same_song(wanted: &DedupeFacts, candidates: &[(i64, &DedupeFacts)]) -> Option<i64> {
    let same_audio = candidates
        .iter()
        .filter(|(_, c)| md5_verdict(wanted, c) == Some(true))
        .map(|(id, _)| *id)
        .min();
    if same_audio.is_some() {
        return same_audio;
    }
    if wanted.title_key.is_empty() {
        return None;
    }

    let mut left: Vec<(i64, &DedupeFacts)> = candidates
        .iter()
        .copied()
        .filter(|(_, c)| {
            md5_verdict(wanted, c).is_none()
                && c.title_key == wanted.title_key
                && c.primary_artist_key == wanted.primary_artist_key
                && (c.duration_ms - wanted.duration_ms).abs() <= RELINK_MAX_DURATION_DELTA_MS
        })
        .collect();
    let tie_breakers: [fn(&DedupeFacts, &DedupeFacts) -> bool; 3] = [
        |a, b| a.album_key == b.album_key,
        |a, b| a.track_no == b.track_no && optional_numbers_agree(a.disc_no, b.disc_no),
        |a, b| a.file_stem == b.file_stem,
    ];
    for agrees in tie_breakers {
        if left.len() > 1 && left.iter().any(|(_, c)| agrees(wanted, c)) {
            left.retain(|(_, c)| agrees(wanted, c));
        }
    }
    let (first, rest) = left.split_first()?;
    // Copies of one recording are interchangeable: take the oldest.
    rest.iter()
        .all(|(_, c)| is_identical(first.1, c))
        .then(|| left.iter().map(|(id, _)| *id).min())
        .flatten()
}
