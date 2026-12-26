//! Album grouping rules for tracks without a reliable `ALBUMARTIST` tag.
//!
//! Albums stay keyed by `(title, album_artist)`. Only the album artist is decided here: per album
//! folder instead of per track, so an OST with guest singers stays one album.

use crate::artist_credit::{artist_match_key, pick_display_name};
use std::path::Path;
use unicode_normalization::UnicodeNormalization;

/// Album artist used for compilations and albums without a dominant artist.
pub const VARIOUS_ARTISTS: &str = "Various Artists";

/// Album artist used when a group has no artist at all.
pub const UNKNOWN_ARTIST: &str = "Unknown Artist";

/// Title of the album that holds every song without an album tag.
pub const UNKNOWN_ALBUM: &str = "Unknown Album";

/// Whether this is the album of songs without an album tag. Its songs have nothing in common, so
/// each one shows its own cover. Only the exact title counts: "÷" and "( )" are real albums.
pub fn is_placeholder_album(title: &str) -> bool {
    title.trim().eq_ignore_ascii_case(UNKNOWN_ALBUM)
}

/// Whether an album artist only says that there are many (`VA`, `V.A.`, `Various`).
pub fn is_various_artists(name: &str) -> bool {
    let lower = name.nfkc().collect::<String>().to_lowercase();
    let words: Vec<&str> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    matches!(
        words.as_slice(),
        ["va"] | ["v", "a"] | ["various"] | ["various", "artist" | "artists"]
    )
}

/// The number in `CD1`, `Disc 2` or `disk03`.
fn disc_number(name: &str) -> Option<u32> {
    let lower = name.trim().to_lowercase();
    let digits = ["disc", "disk", "cd"]
        .iter()
        .find_map(|prefix| lower.strip_prefix(prefix))?
        .trim_start();
    if !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// `CD1`, `Disc 2`, `disk03`: folders that hold one disc of a multi-disc album.
fn is_disc_folder(name: &str) -> bool {
    disc_number(name).is_some()
}

/// Splits the disc off an album title: `OST [Disc 2]`, `OST (CD 2)`, `OST - Disc 2` and
/// `OST Disc 2` give `("OST", 2)`. A title without a disc number, or with nothing else, gives
/// `None`.
pub fn split_disc_suffix(title: &str) -> Option<(&str, u32)> {
    let title = title.trim();
    let (base, disc) = match title.strip_suffix([']', ')', '］', '）']) {
        Some(inner) => inner.rsplit_once(['[', '(', '［', '（'])?,
        None => {
            // The disc word starts the last word (`CD2`) or the one before it (`Disc 2`).
            let (head, last) = title.rsplit_once(char::is_whitespace)?;
            if last.chars().all(|c| c.is_ascii_digit()) {
                let head = head.trim_end();
                let at = head.rfind(char::is_whitespace)?;
                (&title[..at], &title[at..])
            } else {
                (head, last)
            }
        }
    };
    let number = disc_number(disc).filter(|n| *n > 0)?;
    let base = base
        .trim_end()
        .trim_end_matches(['-', '–', '—', ',', ':'])
        .trim_end();
    (!base.is_empty()).then_some((base, number))
}

/// The album directory of a track: its parent folder, or the grandparent when the parent is a
/// disc folder (`Album/CD1/01.flac` → `Album`).
pub fn album_dir_key(track_path: &str) -> String {
    let cleaned = crate::paths::strip_file_uri_str(track_path);
    let path = Path::new(cleaned.as_ref());
    let Some(parent) = path.parent() else {
        return String::new();
    };
    let is_disc = parent
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(is_disc_folder);
    let dir = match (is_disc, parent.parent()) {
        (true, Some(grandparent)) => grandparent,
        _ => parent,
    };
    dir.to_string_lossy().into_owned()
}

/// A normalized album title key: NFKC, casefolded, whitespace collapsed.
pub fn album_title_key(title: &str) -> String {
    let normalized: String = title.nfkc().collect::<String>().to_lowercase();
    normalized.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Resolves the album artist of one album group.
///
/// - an explicit `ALBUMARTIST` on any track wins (its most frequent value);
/// - a compilation flag gives [`VARIOUS_ARTISTS`];
/// - otherwise the primary artist that covers at least half of the tracks, with no other artist
///   covering as many, wins;
/// - otherwise [`VARIOUS_ARTISTS`].
///
/// `primary_artists` holds one `(match_key, display_name)` per track of the group.
pub fn resolve_album_artist(
    explicit_tags: &[Option<&str>],
    is_compilation: bool,
    primary_artists: &[(String, String)],
) -> String {
    let explicit: Vec<&str> = explicit_tags
        .iter()
        .flatten()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if !explicit.is_empty() {
        return pick_display_name(explicit.iter().map(|s| (*s, 1))).to_string();
    }
    if is_compilation {
        return VARIOUS_ARTISTS.to_string();
    }
    if primary_artists.is_empty() {
        return UNKNOWN_ARTIST.to_string();
    }

    let mut counts: Vec<(&str, usize)> = Vec::new();
    for (key, _) in primary_artists {
        match counts.iter_mut().find(|(k, _)| k == key) {
            Some(entry) => entry.1 += 1,
            None => counts.push((key.as_str(), 1)),
        }
    }
    counts.sort_by_key(|entry| std::cmp::Reverse(entry.1));
    let (top_key, top_count) = counts[0];
    let tied = counts.get(1).is_some_and(|(_, c)| *c == top_count);
    if tied || top_count * 2 < primary_artists.len() {
        return VARIOUS_ARTISTS.to_string();
    }
    pick_display_name(
        primary_artists
            .iter()
            .filter(|(key, _)| key == top_key)
            .map(|(_, display)| (display.as_str(), 1)),
    )
    .to_string()
}

/// `(match_key, display)` for a primary artist name, as [`resolve_album_artist`] expects.
pub fn primary_artist_entry(name: &str) -> (String, String) {
    (artist_match_key(name), name.trim().to_string())
}
