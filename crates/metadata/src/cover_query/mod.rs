//! Pure helpers for cover art lookups: text normalization, artist splitting,
//! query relaxation and context-aware candidate scoring. No I/O, so everything is unit-testable.
//!
//! The lookup order is always album first, then artist, and it relaxes step by step
//! while guarding against short-prefix and same-name artist false positives.

mod normalize;
mod query;
mod score;

use crate::{clean_album_title, clean_artist_name};

pub use normalize::*;
use normalize::{fold_romanization, strip_generic_tokens, tokens};
use query::is_short_derived_variant;
pub use query::*;
pub use score::*;

/// Minimum [`match_score`] for callers that pick a cover on an explicit user request
/// (Discord Rich Presence fallback, single-album manual auto-fetch). A mismatch is worse than none.
pub const AUTO_ACCEPT_SCORE: u8 = 75;

/// Stricter [`match_score`] required for unattended background cover fetching across the library.
pub const BACKGROUND_AUTO_ACCEPT_SCORE: u8 = 90;

/// Minimum [`closest_match_score`] for the Discord-only "closest release" fallback.
pub const CLOSEST_ACCEPT_SCORE: u8 = 80;

/// Additional metadata describing an album being matched, used to disambiguate same-name artists
/// and homonymous album titles (e.g. `ELISA` anime vs `Elisa`, `ef` anime vs Swedish band `ef`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AlbumLookupContext {
    pub year: Option<i64>,
    pub track_count: Option<usize>,
    pub sample_tracks: Vec<String>,
    pub release_mbid: Option<String>,
}

/// Candidate release metadata used when scoring against [`AlbumLookupContext`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CandidateContext<'a> {
    pub title: &'a str,
    pub artist: &'a str,
    pub year: Option<i64>,
    pub track_count: Option<usize>,
    pub release_mbid: Option<&'a str>,
}
