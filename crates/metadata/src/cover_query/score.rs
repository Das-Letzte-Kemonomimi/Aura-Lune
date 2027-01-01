//! How well a search result matches the album.

use super::*;
use serde_json::Value;
use std::collections::HashSet;

/// Similarity (0-100) between one wanted album title and a candidate title.
fn title_similarity(wanted: &str, candidate: &str) -> u32 {
    let wanted = normalize(wanted);
    let candidate = normalize(candidate);
    if wanted.is_empty() || candidate.is_empty() {
        return 0;
    }
    if wanted == candidate {
        return 100;
    }

    let wanted_tokens = tokens(&wanted);
    let candidate_tokens = tokens(&candidate);
    let (short, long) = if wanted_tokens.len() <= candidate_tokens.len() {
        (&wanted_tokens, &candidate_tokens)
    } else {
        (&candidate_tokens, &wanted_tokens)
    };

    if long.starts_with(short) {
        // A title that continues the other one ("ef" / "ef a tale of memories").
        let ratio = (short.len() * 100 / long.len()) as u32;
        return (60 + ratio * 40 / 100).min(95);
    }

    let shared = short.iter().filter(|t| long.contains(t)).count();
    let union = short.len() + long.len() - shared;
    (shared * 100 / union.max(1)) as u32
}

/// Matches two single artist names cleanly without arbitrary substring matching inside longer names
/// (so `"ELISA"` does NOT match `"Elisa Toffoli"` or `"Elisa G. Music Artist"`).
fn single_artist_equals(wanted: &str, candidate: &str) -> bool {
    if wanted.is_empty() || candidate.is_empty() {
        return false;
    }
    if wanted == candidate {
        return true;
    }
    if fold_romanization(wanted) == fold_romanization(candidate) {
        return true;
    }
    // Two-word Japanese/Eastern name-order flip: `"shindou kei"` == `"kei shindou"`.
    let wt: Vec<&str> = wanted.split_whitespace().collect();
    let ct: Vec<&str> = candidate.split_whitespace().collect();
    wt.len() == 2
        && ct.len() == 2
        && wt[0] == ct[1]
        && wt[1] == ct[0]
        && wt.iter().all(|t| t.len() >= 3)
}

fn artist_matches(wanted: &[String], candidate: &str) -> bool {
    let candidate_parts: Vec<String> = split_artists(candidate)
        .iter()
        .map(|a| normalize(a))
        .collect();
    let candidate_full = normalize(candidate);
    wanted
        .iter()
        .map(|a| normalize(a))
        .filter(|w| !w.is_empty())
        .any(|w| {
            single_artist_equals(&w, &candidate_full)
                || candidate_parts
                    .iter()
                    .any(|cp| single_artist_equals(&w, cp))
        })
}

fn compute_title_score(album: &str, cand_title: &str) -> u32 {
    let cand_clean = clean_album_title(cand_title);
    let wanted_clean = clean_album_title(album);
    let direct_clean = strip_generic_tokens(&normalize(&wanted_clean));
    let cand_stripped = strip_generic_tokens(&normalize(&cand_clean));

    let base_max = title_similarity(album, cand_title)
        .max(title_similarity(&wanted_clean, &cand_clean))
        .max(title_similarity(&wanted_clean, cand_title))
        .max(if direct_clean.chars().count() >= 4 {
            title_similarity(&direct_clean, &cand_stripped)
        } else {
            0
        });

    let full_norm = normalize(&wanted_clean);
    let full_token_count = tokens(&full_norm).len().max(1);
    let variant_max = album_variants(album)
        .into_iter()
        .filter(|variant| !is_short_derived_variant(variant, &full_norm))
        .map(|variant| {
            let sim =
                title_similarity(&variant, &cand_clean).max(title_similarity(&variant, cand_title));
            let v_tokens = tokens(&normalize(&variant)).len().max(1);
            if v_tokens < full_token_count {
                // Shortened suffix/prefix variants cap slightly below an exact full-title match.
                sim.min(95)
            } else {
                sim
            }
        })
        .max()
        .unwrap_or(0);

    base_max.max(variant_max)
}

/// Scores how well a candidate (title + artist) matches what we are looking for, 0-100.
/// The title weighs more than the artist. A wrong artist caps an exact title below
/// [`AUTO_ACCEPT_SCORE`], and an unknown wanted artist caps the score at 85.
pub fn match_score(album: &str, artist: &str, cand_title: &str, cand_artist: &str) -> u8 {
    let title = compute_title_score(album, cand_title);
    let cleaned_artist = clean_artist_name(artist);
    let wanted_artists = split_artists(&cleaned_artist);
    let score = if is_neutral_artist(&cleaned_artist) {
        title * 85 / 100
    } else if artist_matches(&wanted_artists, cand_artist) {
        (title * 65 + 100 * 35) / 100
    } else {
        title * 65 / 100
    };
    score.min(100) as u8
}

/// Context-aware match score: combines text matching with release year and track-count checks
/// so two artists sharing the same name (or homonymous album titles) are disambiguated cleanly.
pub fn match_score_with_context(
    album: &str,
    artist: &str,
    ctx: &AlbumLookupContext,
    cand: &CandidateContext<'_>,
) -> u8 {
    if let (Some(wanted_mbid), Some(cand_mbid)) = (
        ctx.release_mbid.as_deref().filter(|m| !m.trim().is_empty()),
        cand.release_mbid.filter(|m| !m.trim().is_empty()),
    ) && wanted_mbid.eq_ignore_ascii_case(cand_mbid)
    {
        return 100;
    }

    let mut score = i32::from(match_score(album, artist, cand.title, cand.artist));

    if let (Some(wy), Some(cy)) = (ctx.year, cand.year) {
        let diff = (wy - cy).abs();
        if diff <= 1 {
            score += 6;
        } else if diff >= 4 {
            score -= 22;
        }
    }

    if let (Some(wt), Some(ct)) = (
        ctx.track_count.filter(|&t| t >= 2),
        cand.track_count.filter(|&t| t >= 1),
    ) {
        let diff = wt.abs_diff(ct);
        let max_t = wt.max(ct);
        let min_t = wt.min(ct);
        if diff == 0 || (wt >= 5 && diff <= 1) {
            score += 8;
        } else if diff >= 8 || (diff > 2 && max_t >= min_t * 2) {
            score -= 25;
        }
    }

    score.clamp(0, 100) as u8
}

/// Fewest words a title variant needs to count as distinctive for [`closest_match_score`].
const CLOSEST_MIN_TOKENS: usize = 3;

/// Scores a candidate by title identity with a distinctive variant of the wanted album title, so an
/// edition or arrangement album (`... Soundtrack Weiss Edition`) finds its parent release
/// (`... Original Soundtrack`). Artist and track count are not penalised; a matching artist only
/// adds a tie-break bonus. Returns 0 unless the cleaned candidate title equals a variant of at least
/// [`CLOSEST_MIN_TOKENS`] words, so short or generic titles (`ef`, `Greatest Hits`) never match.
pub fn closest_match_score(album: &str, artist: &str, cand_title: &str, cand_artist: &str) -> u8 {
    if is_unknown_album(album) {
        return 0;
    }
    let wanted_full = normalize(&clean_album_title(album));
    let candidate = normalize(&clean_album_title(cand_title));
    let identical = album_variants(album).into_iter().any(|variant| {
        let norm = normalize(&variant);
        norm == candidate
            && tokens(&norm).len() >= CLOSEST_MIN_TOKENS
            && !is_short_derived_variant(&variant, &wanted_full)
    });
    if !identical {
        return 0;
    }
    let cleaned_artist = clean_artist_name(artist);
    let bonus = if !is_neutral_artist(&cleaned_artist)
        && artist_matches(&split_artists(&cleaned_artist), cand_artist)
    {
        15
    } else {
        0
    };
    80 + bonus
}

/// Whether a candidate's artist credit contains any of the wanted artists.
pub fn artists_match(wanted: &str, candidate: &str) -> bool {
    artist_matches(&split_artists(&clean_artist_name(wanted)), candidate)
}

/// Titles of an album's tracks, to recognise its release by the songs on it.
pub(crate) struct SampleTitles(HashSet<String>);

impl SampleTitles {
    /// `None` when no title is long enough to tell anything.
    pub fn new(titles: &[String]) -> Option<Self> {
        let titles: HashSet<String> = titles
            .iter()
            .map(|title| normalize(&clean_album_title(title)))
            .filter(|title| title.len() >= 3)
            .collect();
        (!titles.is_empty()).then_some(Self(titles))
    }

    /// Whether one of the `tracks` of a service's answer, objects with a `title`, is among them.
    pub fn is_on(&self, tracks: &[Value]) -> bool {
        tracks
            .iter()
            .filter_map(|track| track["title"].as_str())
            .any(|title| self.0.contains(&normalize(&clean_album_title(title))))
    }
}
