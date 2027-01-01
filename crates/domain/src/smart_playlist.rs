//! Smart playlists: rules that pick library tracks, plus the order and size of the result.
//!
//! Pure rules only. [`SmartRules`] is both the JSON stored in the database and the JSON the editor
//! sends, and code can build it directly.

use crate::DomainError;
use crate::autoplay::CamelotKey;
use crate::genre::{genre_key, split_genres, statistic_genres};
use crate::queue::SplitMix64;
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;

/// Most rules one smart playlist holds.
pub const MAX_RULES: usize = 50;
/// Largest size limit a smart playlist can ask for.
pub const MAX_LIMIT: u32 = 100_000;
const SECONDS_PER_DAY: i64 = 86_400;

/// Whether a track has to satisfy every rule or just one of them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchMode {
    #[default]
    All,
    Any,
}

/// A comparison with a number. Values are compared as whole numbers, the way the library shows
/// them (a tempo of 127.6 BPM is 128).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", content = "value", rename_all = "snake_case")]
pub enum NumberTest {
    Is(f64),
    AtLeast(f64),
    AtMost(f64),
    /// Both ends included, in either order.
    Between(f64, f64),
}

impl NumberTest {
    fn passes(self, actual: f64) -> bool {
        let actual = actual.round();
        match self {
            Self::Is(value) => actual == value.round(),
            Self::AtLeast(value) => actual >= value,
            Self::AtMost(value) => actual <= value,
            Self::Between(a, b) => actual >= a.min(b) && actual <= a.max(b),
        }
    }

    fn is_finite(self) -> bool {
        match self {
            Self::Is(a) | Self::AtLeast(a) | Self::AtMost(a) => a.is_finite(),
            Self::Between(a, b) => a.is_finite() && b.is_finite(),
        }
    }
}

/// A comparison with a point in time, counted back from now.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", content = "value", rename_all = "snake_case")]
pub enum DateTest {
    /// Happened during the last N days.
    WithinDays(u32),
    /// Did not happen during the last N days, which includes "never".
    NotWithinDays(u32),
}

impl DateTest {
    fn passes(self, happened_at: Option<i64>, now: i64) -> bool {
        // 0 is what rows from before the column existed carry.
        let happened_at = happened_at.filter(|at| *at > 0);
        let within =
            |days: u32| happened_at.is_some_and(|at| now - at <= i64::from(days) * SECONDS_PER_DAY);
        match self {
            Self::WithinDays(days) => within(days),
            Self::NotWithinDays(days) => !within(days),
        }
    }
}

/// A comparison with a text tag, ignoring case. The negated forms also match a missing tag.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", content = "value", rename_all = "snake_case")]
pub enum TextTest {
    Is(String),
    IsNot(String),
    Contains(String),
    NotContains(String),
}

impl TextTest {
    fn value(&self) -> &str {
        match self {
            Self::Is(v) | Self::IsNot(v) | Self::Contains(v) | Self::NotContains(v) => v,
        }
    }

    /// The outcome, from how a track's tag compares with the value.
    fn passes(&self, is: impl Fn() -> bool, contains: impl Fn() -> bool) -> bool {
        match self {
            Self::Is(_) => is(),
            Self::IsNot(_) => !is(),
            Self::Contains(_) => contains(),
            Self::NotContains(_) => !contains(),
        }
    }
}

/// A comparison with the musical key. Both Camelot codes (`8A`) and names (`Am`) work.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", content = "value", rename_all = "snake_case")]
pub enum KeyTest {
    Is(String),
    IsNot(String),
    /// Mixes well: the same key, the relative major/minor or a neighbour on the Camelot wheel.
    CompatibleWith(String),
}

impl KeyTest {
    fn value(&self) -> &str {
        match self {
            Self::Is(v) | Self::IsNot(v) | Self::CompatibleWith(v) => v,
        }
    }

    fn passes(&self, wanted: CamelotKey, actual: Option<CamelotKey>) -> bool {
        match self {
            Self::Is(_) => actual == Some(wanted),
            Self::IsNot(_) => actual != Some(wanted),
            Self::CompatibleWith(_) => actual.is_some_and(|key| wanted.is_compatible(key)),
        }
    }
}

/// One condition on one property of a track.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "field", rename_all = "snake_case")]
pub enum SmartRule {
    PlayCount(NumberTest),
    /// Stars, 0 (unrated) to 5.
    Rating(NumberTest),
    /// Tracks that were never analysed have no tempo and match no tempo rule.
    Bpm(NumberTest),
    /// Lossy files have no bit depth and match no bit depth rule.
    BitDepth(NumberTest),
    LastPlayed(DateTest),
    DateAdded(DateTest),
    Favorite {
        value: bool,
    },
    Key(KeyTest),
    Genre(TextTest),
    Format(TextTest),
}

/// What the result is ordered by.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SmartSortField {
    Title,
    Artist,
    PlayCount,
    LastPlayed,
    Rating,
    Bpm,
    DateAdded,
    /// A shuffle that stays the same for a day.
    Random,
}

/// The order of the result. Tracks without the value come last in either direction.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SmartSort {
    pub field: SmartSortField,
    #[serde(default)]
    pub descending: bool,
}

/// Everything that defines a smart playlist apart from its name.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SmartRules {
    #[serde(default)]
    pub match_mode: MatchMode,
    /// No rules means every track.
    #[serde(default)]
    pub rules: Vec<SmartRule>,
    /// `None` keeps the library's own order.
    #[serde(default)]
    pub sort: Option<SmartSort>,
    /// Keep only the first N tracks of the sorted result.
    #[serde(default)]
    pub limit: Option<u32>,
}

/// A saved smart playlist.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SmartPlaylist {
    pub id: i64,
    pub name: String,
    pub rules: SmartRules,
}

/// The properties of a library track that rules look at.
#[derive(Debug, Clone, Copy, Default)]
pub struct SmartTrack<'a> {
    pub id: i64,
    pub title: &'a str,
    pub artist: &'a str,
    /// The genre field as stored, several genres joined with `;`.
    pub genre: Option<&'a str>,
    pub format: &'a str,
    pub bit_depth: Option<i64>,
    pub play_count: i64,
    /// Unix seconds.
    pub last_played_at: Option<i64>,
    pub rating: i64,
    pub favorite: bool,
    pub bpm: Option<f64>,
    pub key: Option<&'a str>,
    /// Unix seconds.
    pub added_at: Option<i64>,
}

/// Whether a track satisfies a rule at a moment (Unix seconds).
pub type TrackTest<'a> = Box<dyn Fn(&SmartTrack<'_>, i64) -> bool + 'a>;

impl SmartRule {
    /// The rule as a test. Its value is parsed once, ready to look at many tracks.
    pub fn prepare(&self) -> TrackTest<'_> {
        match self {
            Self::PlayCount(test) => Box::new(|track, _| test.passes(track.play_count as f64)),
            Self::Rating(test) => Box::new(|track, _| test.passes(track.rating as f64)),
            Self::Bpm(test) => Box::new(|track, _| {
                let bpm = track.bpm.filter(|bpm| *bpm > 0.0);
                bpm.is_some_and(|bpm| test.passes(bpm))
            }),
            Self::BitDepth(test) => Box::new(|track, _| {
                let depth = track.bit_depth;
                depth.is_some_and(|depth| test.passes(depth as f64))
            }),
            Self::LastPlayed(test) => Box::new(|track, now| test.passes(track.last_played_at, now)),
            Self::DateAdded(test) => Box::new(|track, now| test.passes(track.added_at, now)),
            Self::Favorite { value } => Box::new(|track, _| track.favorite == *value),
            Self::Key(test) => {
                let wanted = CamelotKey::parse(test.value());
                Box::new(move |track, _| {
                    let actual = track.key.and_then(CamelotKey::parse);
                    wanted.is_some_and(|wanted| test.passes(wanted, actual))
                })
            }
            // "Is" compares whole genres, so spellings and aliases of one genre match each other.
            // "Contains" looks inside the tag text, so `rock` finds `J-Rock`.
            Self::Genre(test) => {
                let wanted = statistic_genres(test.value());
                let text = genre_key(test.value());
                Box::new(move |track, _| {
                    let tag = track.genre.unwrap_or_default();
                    let is = || {
                        let genres = statistic_genres(tag);
                        genres.iter().any(|g| wanted.iter().any(|w| w.key == g.key))
                    };
                    let contains = || {
                        let genres = split_genres(tag);
                        !text.is_empty() && genres.iter().any(|g| genre_key(g).contains(&text))
                    };
                    test.passes(is, contains)
                })
            }
            Self::Format(test) => {
                let wanted = test.value().trim().to_lowercase();
                Box::new(move |track, _| {
                    let actual = track.format.trim().to_lowercase();
                    test.passes(|| actual == wanted, || actual.contains(&wanted))
                })
            }
        }
    }

    fn validate(&self) -> Result<(), DomainError> {
        let invalid = |what: &str| Err(DomainError::Validation(what.to_string()));
        match self {
            Self::PlayCount(test) | Self::Rating(test) | Self::Bpm(test) | Self::BitDepth(test)
                if !test.is_finite() =>
            {
                invalid("A rule needs a number")
            }
            Self::Genre(test) | Self::Format(test) if test.value().trim().is_empty() => {
                invalid("A rule needs a value")
            }
            Self::Key(test) if CamelotKey::parse(test.value()).is_none() => {
                invalid("A key rule needs a key such as 8A or Am")
            }
            _ => Ok(()),
        }
    }
}

impl SmartRules {
    /// Rejects rule sets that cannot mean anything.
    pub fn validate(&self) -> Result<(), DomainError> {
        if self.rules.len() > MAX_RULES {
            return Err(DomainError::Validation(format!(
                "A smart playlist holds at most {MAX_RULES} rules"
            )));
        }
        if self
            .limit
            .is_some_and(|limit| limit == 0 || limit > MAX_LIMIT)
        {
            return Err(DomainError::Validation(format!(
                "The track limit must be between 1 and {MAX_LIMIT}"
            )));
        }
        self.rules.iter().try_for_each(SmartRule::validate)
    }

    /// The ids of the playlist's tracks in playlist order. `tracks` is in library order, which
    /// breaks ties and is kept when there is no sort.
    pub fn select(&self, tracks: &[SmartTrack<'_>], now: i64) -> Vec<i64> {
        let tests: Vec<TrackTest<'_>> = self.rules.iter().map(SmartRule::prepare).collect();
        let matches = |track: &SmartTrack<'_>| match self.match_mode {
            MatchMode::All => tests.iter().all(|test| test(track, now)),
            MatchMode::Any => tests.is_empty() || tests.iter().any(|test| test(track, now)),
        };
        let mut picked: Vec<&SmartTrack<'_>> =
            tracks.iter().filter(|track| matches(track)).collect();
        if let Some(sort) = self.sort {
            sort.apply(&mut picked, now);
        }
        let limit = self.limit.map_or(usize::MAX, |limit| limit as usize);
        picked
            .into_iter()
            .take(limit)
            .map(|track| track.id)
            .collect()
    }
}

impl SmartSort {
    fn apply(self, tracks: &mut [&SmartTrack<'_>], now: i64) {
        let positive = |value: i64| (value > 0).then_some(value);
        let folded = |text: &str| {
            let text = text.trim();
            (!text.is_empty()).then(|| text.to_lowercase())
        };
        match self.field {
            SmartSortField::Title => self.by_key(tracks, |track| folded(track.title)),
            SmartSortField::Artist => self.by_key(tracks, |track| folded(track.artist)),
            SmartSortField::PlayCount => self.by_key(tracks, |track| Some(track.play_count)),
            SmartSortField::LastPlayed => {
                self.by_key(tracks, |track| track.last_played_at.and_then(positive));
            }
            SmartSortField::Rating => self.by_key(tracks, |track| positive(track.rating)),
            // Tempos are compared as the whole numbers the library shows.
            SmartSortField::Bpm => self.by_key(tracks, |track| {
                let bpm = track.bpm.filter(|bpm| *bpm > 0.0);
                bpm.map(|bpm| bpm.round() as i64)
            }),
            SmartSortField::DateAdded => {
                self.by_key(tracks, |track| track.added_at.and_then(positive));
            }
            SmartSortField::Random => {
                let day = (now / SECONDS_PER_DAY) as u64;
                tracks
                    .sort_by_cached_key(|track| SplitMix64::new(day ^ track.id as u64).next_u64());
            }
        }
    }

    /// Sorts by a key that is worked out once per track; tracks without one come last.
    fn by_key<K: Ord>(
        self,
        tracks: &mut [&SmartTrack<'_>],
        key_of: impl Fn(&SmartTrack<'_>) -> Option<K>,
    ) {
        if self.descending {
            tracks.sort_by_cached_key(|track| {
                let key = key_of(track);
                (key.is_none(), Reverse(key))
            });
        } else {
            tracks.sort_by_cached_key(|track| {
                let key = key_of(track);
                (key.is_none(), key)
            });
        }
    }
}
