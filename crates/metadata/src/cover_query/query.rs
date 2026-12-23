//! What to search for, from the exact album to looser variants.

use super::*;

/// One step of the query ladder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CoverQuery {
    pub album: String,
    pub artist: Option<String>,
}

/// Album titles to try, from most specific to relaxed:
/// 1. Cleaned title (keeping main words intact)
/// 2. Meaningful suffixes after separators (e.g. `ef - ... OP Single - euphoric field` -> `euphoric field`)
/// 3. Prefixes before subtitle separators (`ef - a tale of memories`, skipping ultra-short fragments from multi-word titles unless helpful with artist)
pub fn album_variants(album: &str) -> Vec<String> {
    let cleaned = clean_album_title(album);
    let mut candidates = vec![cleaned.clone()];

    // Collect suffixes first from the last separator (`- euphoric field`, `-espressivo-`), since
    // Japanese OST/single tags often put the franchise prefix first and actual release title last.
    for separator in [" - ", " – ", " — ", ": "] {
        if let Some((_, tail)) = cleaned.rsplit_once(separator) {
            let trimmed_tail = tail.trim_matches(|c: char| !c.is_alphanumeric());
            if normalize(trimmed_tail).chars().count() >= 4 {
                candidates.push(trimmed_tail.to_string());
            }
        }
    }

    for separator in [" - ", " – ", ". ", ": ", " | "] {
        if let Some((head, _)) = cleaned.split_once(separator) {
            candidates.push(head.to_string());
        }
    }

    let mut out: Vec<String> = Vec::new();
    for candidate in candidates {
        let trimmed = candidate
            .trim_matches(|c: char| !c.is_alphanumeric())
            .to_string();
        let key = normalize(&trimmed);
        if key.chars().count() < 2 || out.iter().any(|v| normalize(v) == key) {
            continue;
        }
        out.push(trimmed);
    }
    if out.is_empty() {
        out.push(album.trim().to_string());
    }
    out
}

pub(super) fn is_short_derived_variant(variant: &str, full_norm: &str) -> bool {
    let v_norm = normalize(variant);
    let v_tokens = tokens(&v_norm);
    let f_tokens = tokens(full_norm);
    f_tokens.len() >= 3
        && (v_norm.chars().count() <= 3 || (v_tokens.len() == 1 && v_norm.chars().count() <= 4))
}

/// Builds the relaxation ladder for a lookup. Earlier entries are stricter.
/// Derived ultra-short fragments (like 2-char franchise prefixes `ef` from long titles)
/// are only queried with an artist constraint, never artist-less.
pub fn query_ladder(album: &str, artist: &str) -> Vec<CoverQuery> {
    let variants = album_variants(album);
    let full_artist = clean_artist_name(artist);
    let full_artist = if is_neutral_artist(&full_artist) {
        None
    } else {
        Some(full_artist)
    };
    let primary = full_artist
        .as_deref()
        .and_then(|a| split_artists(a).into_iter().next());
    let head = variants.first().map(String::as_str).unwrap_or_default();
    let head_norm = normalize(head);

    let mut ladder: Vec<CoverQuery> = Vec::new();
    let mut push = |album: &str, artist: Option<&str>| {
        let query = CoverQuery {
            album: album.to_string(),
            artist: artist.map(str::to_string),
        };
        let key = |q: &CoverQuery| {
            (
                normalize(&q.album),
                q.artist.as_deref().map(normalize).unwrap_or_default(),
            )
        };
        if (query.album.is_empty() && query.artist.is_none())
            || ladder.iter().any(|q| key(q) == key(&query))
        {
            return;
        }
        ladder.push(query);
    };

    push(head, full_artist.as_deref());
    push(head, primary.as_deref());
    for variant in variants.iter().skip(1) {
        push(variant, primary.as_deref());
    }
    push(head, None);
    for variant in variants.iter().skip(1) {
        if !is_short_derived_variant(variant, &head_norm) {
            push(variant, None);
        }
    }
    ladder
}

/// True when the query metadata alone is prone to homonym/short-name collisions
/// (neutral artist, ultra-short artist/album name like `ef`, or single-word artist).
pub fn is_ambiguity_prone(album: &str, artist: &str) -> bool {
    let cleaned_artist = clean_artist_name(artist);
    if is_neutral_artist(&cleaned_artist) {
        return true;
    }
    let norm_artist = normalize(&cleaned_artist);
    let artist_words = tokens(&norm_artist);
    if artist_words.len() == 1 && norm_artist.chars().count() <= 5 {
        return true;
    }
    let norm_album = normalize(&clean_album_title(album));
    tokens(&norm_album).len() == 1 && norm_album.chars().count() <= 4
}
