//! Autoplay: ranking library tracks that continue an ended queue.
//!
//! Pure rules only. The host loads the seed and candidate tracks from the database and appends the
//! picks to the queue.

use crate::album_grouping::{UNKNOWN_ARTIST, VARIOUS_ARTISTS};
use crate::genre::{split_genres, statistic_genres};
use crate::queue::SplitMix64;
use std::collections::{HashMap, HashSet};
use std::fmt;

/// Most tracks one batch takes from a single album, while other albums are available.
const MAX_PER_ALBUM: usize = 2;
/// Tempo difference (relative to the seed) up to which two tracks count as close.
const BPM_TOLERANCE: f64 = 0.08;

const SAME_ARTIST: f64 = 40.0;
const SAME_ALBUM_ARTIST: f64 = 15.0;
const SAME_GENRE: f64 = 25.0;
const CLOSE_BPM: f64 = 10.0;
const COMPATIBLE_KEY: f64 = 10.0;
const FAVORITE: f64 = 5.0;
const RECENTLY_SKIPPED: f64 = -20.0;
/// What the closest-sounding candidate gets over the least alike one: the heaviest single
/// signal, but not enough to outweigh everything the tags say.
const SOUNDS_ALIKE: f64 = 60.0;
/// Upper bound of the random part of a score, so equal matches do not always play in one order.
const JITTER: f64 = 8.0;

/// The properties of a library track that Autoplay compares.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AutoplayCandidate {
    pub id: i64,
    /// Its primary artists.
    pub artists: Vec<String>,
    pub album_artist: Option<String>,
    pub album_id: Option<i64>,
    pub genre: Option<String>,
    pub bpm: Option<f64>,
    pub key: Option<String>,
    pub favorite: bool,
    /// 0 to 5.
    pub rating: u8,
    pub recently_skipped: bool,
    /// How alike it sounds to the seed (cosine similarity), when both have been analysed.
    pub similarity: Option<f32>,
}

/// What the recently played tracks of the queue have in common.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AutoplaySeed {
    /// Without placeholders such as "Unknown Artist".
    pub artists: Vec<String>,
    pub album_artists: Vec<String>,
    pub genres: Vec<String>,
    /// Tempo and key of the latest seed track that has them.
    pub bpm: Option<f64>,
    pub key: Option<CamelotKey>,
}

impl AutoplaySeed {
    /// Builds the seed from tracks in play order (the current track last).
    pub fn from_tracks(tracks: &[AutoplayCandidate]) -> Self {
        let mut seed = Self::default();
        for track in tracks {
            for artist in &track.artists {
                push_name(&mut seed.artists, artist);
            }
            if let Some(album_artist) = &track.album_artist {
                push_name(&mut seed.album_artists, album_artist);
            }
            for genre in split_genres(track.genre.as_deref().unwrap_or_default()) {
                push_name(&mut seed.genres, genre);
            }
            if let Some(bpm) = track.bpm.filter(|bpm| *bpm > 0.0) {
                seed.bpm = Some(bpm);
            }
            if let Some(key) = track.key.as_deref().and_then(CamelotKey::parse) {
                seed.key = Some(key);
            }
        }
        seed
    }
}

fn push_name(names: &mut Vec<String>, raw: &str) {
    let name = raw.trim();
    let placeholder = [UNKNOWN_ARTIST, VARIOUS_ARTISTS]
        .iter()
        .any(|p| p.eq_ignore_ascii_case(name));
    if !name.is_empty() && !placeholder && !names.iter().any(|n| n == name) {
        names.push(name.to_string());
    }
}

/// A position on the Camelot wheel: `number` 1 to 12, minor (`A`) or major (`B`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CamelotKey {
    pub number: u8,
    pub minor: bool,
}

impl fmt::Display for CamelotKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}{}", self.number, if self.minor { 'A' } else { 'B' })
    }
}

impl CamelotKey {
    /// Reads a Camelot code (`8A`) or a key name (`Am`, `A m`, `F# minor`, `C Maj`, `Bb`).
    pub fn parse(raw: &str) -> Option<Self> {
        let compact: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
        if compact.starts_with(|c: char| c.is_ascii_digit()) {
            let mut chars = compact.chars();
            let minor = match chars.next_back()?.to_ascii_uppercase() {
                'A' => true,
                'B' => false,
                _ => return None,
            };
            let number: u8 = chars.as_str().parse().ok()?;
            return (1..=12).contains(&number).then_some(Self { number, minor });
        }

        let mut chars = compact.chars();
        let mut pitch: u8 = match chars.next()?.to_ascii_uppercase() {
            'C' => 0,
            'D' => 2,
            'E' => 4,
            'F' => 5,
            'G' => 7,
            'A' => 9,
            'B' => 11,
            _ => return None,
        };
        let mut mode = chars.as_str();
        if let Some(rest) = mode.strip_prefix('#') {
            pitch = (pitch + 1) % 12;
            mode = rest;
        } else if let Some(rest) = mode.strip_prefix('b') {
            pitch = (pitch + 11) % 12;
            mode = rest;
        }
        let minor = match mode.to_ascii_lowercase().as_str() {
            "m" | "min" | "minor" | "moll" => true,
            "" | "maj" | "major" | "dur" => false,
            _ => return None,
        };
        // A minor key shares its number with the major key three semitones above.
        let major_pitch = if minor { (pitch + 3) % 12 } else { pitch };
        let number = (major_pitch * 7 + 7) % 12 + 1;
        Some(Self { number, minor })
    }

    /// The same key, the relative major/minor, or one step on the wheel in the same mode.
    pub fn is_compatible(self, other: Self) -> bool {
        if self.number == other.number {
            return true;
        }
        let distance = self.number.abs_diff(other.number);
        distance.min(12 - distance) == 1 && self.minor == other.minor
    }
}

/// Picks up to `batch` candidate ids, best match first, spreading the picks over albums.
///
/// `rng_seed` drives the jitter: the same inputs give the same picks, whatever the input order.
pub fn rank_candidates(
    seed: &AutoplaySeed,
    candidates: &[AutoplayCandidate],
    batch: usize,
    rng_seed: u64,
) -> Vec<i64> {
    let lower = |names: &[String]| -> HashSet<String> {
        names.iter().map(|name| name.to_lowercase()).collect()
    };
    let artists = lower(&seed.artists);
    let album_artists = lower(&seed.album_artists);
    let genres: HashSet<String> = statistic_genres(&seed.genres.join(";"))
        .into_iter()
        .map(|genre| genre.key)
        .collect();

    // Similarities of one model sit in a narrow band, so they are compared with each other.
    let (least, most) = candidates
        .iter()
        .filter_map(|track| track.similarity)
        .fold((f32::MAX, f32::MIN), |(low, high), s| {
            (low.min(s), high.max(s))
        });

    let mut scored: Vec<(f64, &AutoplayCandidate)> = candidates
        .iter()
        .map(|track| {
            let mut score = 0.0;
            if track
                .artists
                .iter()
                .any(|name| artists.contains(&name.trim().to_lowercase()))
            {
                score += SAME_ARTIST;
            }
            if track
                .album_artist
                .as_deref()
                .is_some_and(|name| album_artists.contains(&name.trim().to_lowercase()))
            {
                score += SAME_ALBUM_ARTIST;
            }
            if statistic_genres(track.genre.as_deref().unwrap_or_default())
                .iter()
                .any(|genre| genres.contains(&genre.key))
            {
                score += SAME_GENRE;
            }
            if let (Some(seed_bpm), Some(bpm)) = (seed.bpm, track.bpm.filter(|bpm| *bpm > 0.0)) {
                let difference = (bpm - seed_bpm).abs() / seed_bpm;
                if difference <= BPM_TOLERANCE {
                    score += CLOSE_BPM * (1.0 - difference / BPM_TOLERANCE);
                }
            }
            if let (Some(seed_key), Some(key)) =
                (seed.key, track.key.as_deref().and_then(CamelotKey::parse))
                && seed_key.is_compatible(key)
            {
                score += COMPATIBLE_KEY;
            }
            if let Some(similarity) = track.similarity.filter(|_| most > least) {
                score += SOUNDS_ALIKE * f64::from((similarity - least) / (most - least));
            }
            if track.favorite {
                score += FAVORITE;
            }
            score += f64::from(track.rating.min(5));
            if track.recently_skipped {
                score += RECENTLY_SKIPPED;
            }
            let noise = SplitMix64::new(rng_seed.wrapping_add(track.id as u64)).next_u64();
            score += (noise % 1000) as f64 / 1000.0 * JITTER;
            (score, track)
        })
        .collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.id.cmp(&b.1.id)));

    let mut picks = Vec::with_capacity(batch);
    let mut over_cap = Vec::new();
    let mut per_album: HashMap<i64, usize> = HashMap::new();
    for (_, track) in scored {
        if picks.len() == batch {
            break;
        }
        if let Some(album_id) = track.album_id {
            let taken = per_album.entry(album_id).or_default();
            if *taken >= MAX_PER_ALBUM {
                over_cap.push(track.id);
                continue;
            }
            *taken += 1;
        }
        picks.push(track.id);
    }
    // A library with few albums still gets a full batch.
    let missing = batch - picks.len();
    picks.extend(over_cap.into_iter().take(missing));
    picks
}
