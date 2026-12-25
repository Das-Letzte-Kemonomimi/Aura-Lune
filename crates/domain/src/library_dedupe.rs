//! Duplicate, relink and missing-file rules for the library refresh.
//!
//! Everything here is a pure decision over facts the caller loaded: the file system is reached
//! only through the `exists` closure passed to [`classify_missing`].

use crate::paths::is_inside;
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
    match (a, b) {
        (Some(x), Some(y)) => x == y,
        _ => true,
    }
}

/// Both sides carry an audio MD5: `Some(equal)`. Otherwise `None`.
fn md5_verdict(a: &DedupeFacts, b: &DedupeFacts) -> Option<bool> {
    match (&a.audio_md5, &b.audio_md5) {
        (Some(x), Some(y)) => Some(x.eq_ignore_ascii_case(y)),
        _ => None,
    }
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
pub fn is_lossless_format(format: &str) -> bool {
    matches!(
        format.to_ascii_lowercase().as_str(),
        "flac" | "wav" | "aiff" | "aif" | "ape" | "wv" | "dsf" | "dff" | "tta"
    )
}

/// Index of the row to keep: existing file, then higher bit depth, higher sample rate, lossless
/// format, larger file, and finally the lower (older) id. Returns `0` for an empty slice.
pub fn pick_keeper(candidates: &[KeeperFacts]) -> usize {
    candidates
        .iter()
        .enumerate()
        .max_by(|(_, a), (_, b)| {
            a.file_exists
                .cmp(&b.file_exists)
                .then_with(|| a.bit_depth.unwrap_or(0).cmp(&b.bit_depth.unwrap_or(0)))
                .then_with(|| a.sample_rate.cmp(&b.sample_rate))
                .then_with(|| is_lossless_format(&a.format).cmp(&is_lossless_format(&b.format)))
                .then_with(|| a.file_size.cmp(&b.file_size))
                .then_with(|| b.id.cmp(&a.id))
        })
        .map(|(idx, _)| idx)
        .unwrap_or(0)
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
    let total_normals = path
        .components()
        .filter(|c| matches!(c, Component::Normal(_)))
        .count();
    let depth = default_anchor_depth(path).min(total_normals.saturating_sub(1));
    let mut anchor = PathBuf::new();
    let mut normals = 0;
    for component in path.components() {
        if matches!(component, Component::Normal(_)) {
            if normals == depth {
                break;
            }
            normals += 1;
        }
        anchor.push(component);
    }
    anchor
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
