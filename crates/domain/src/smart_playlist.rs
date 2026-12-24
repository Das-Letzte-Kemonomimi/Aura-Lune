//! Smart playlists: rules that pick library tracks, plus the order and size of the result.
//!
//! Pure rules only. [`SmartRules`] is both the JSON stored in the database and the JSON the editor
//! sends, and code can build it directly.

use crate::DomainError;
use crate::autoplay::CamelotKey;
use crate::genre::{genre_key, split_genres, statistic_genres};
use crate::queue::SplitMix64;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;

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

/// A rule with its value parsed once, ready to look at many tracks.
enum PreparedRule<'a> {
    /// The value is compared as it is.
    Plain(&'a SmartRule),
    /// `None` when the value is no key.
    Key(&'a KeyTest, Option<CamelotKey>),
    Genre(&'a TextTest, WantedGenre),
    /// The value in lower case.
    Format(&'a TextTest, String),
}

struct WantedGenre {
    /// Keys of the whole genres the value names, for "is".
    genres: Vec<String>,
    /// Key of the value itself, for "contains".
    text: String,
}

impl<'a> PreparedRule<'a> {
    fn new(rule: &'a SmartRule) -> Self {
        match rule {
            SmartRule::Key(test) => Self::Key(test, CamelotKey::parse(test.value())),
            SmartRule::Genre(test) => {
                let wanted = test.value().trim();
                let genres = statistic_genres(wanted);
                Self::Genre(
                    test,
                    WantedGenre {
                        genres: genres.into_iter().map(|genre| genre.key).collect(),
                        text: genre_key(wanted),
                    },
                )
            }
            SmartRule::Format(test) => Self::Format(test, test.value().trim().to_lowercase()),
            rule => Self::Plain(rule),
        }
    }

    fn matches(&self, track: &SmartTrack<'_>, now: i64) -> bool {
        match self {
            Self::Plain(rule) => rule.plain_matches(track, now),
            Self::Key(test, wanted) => {
                wanted.is_some_and(|wanted| key_matches(test, wanted, track.key))
            }
            Self::Genre(test, wanted) => {
                genre_matches(test, wanted, track.genre.unwrap_or_default())
            }
            Self::Format(test, wanted) => format_matches(test, wanted, track.format),
        }
    }
}

impl SmartRule {
    /// Whether the track satisfies this rule at `now` (Unix seconds).
    pub fn matches(&self, track: &SmartTrack<'_>, now: i64) -> bool {
        PreparedRule::new(self).matches(track, now)
    }

    /// The rules whose value needs no preparation; the others are in [`PreparedRule`].
    fn plain_matches(&self, track: &SmartTrack<'_>, now: i64) -> bool {
        match self {
            Self::PlayCount(test) => test.passes(track.play_count as f64),
            Self::Rating(test) => test.passes(track.rating as f64),
            Self::Bpm(test) => track
                .bpm
                .filter(|bpm| *bpm > 0.0)
                .is_some_and(|bpm| test.passes(bpm)),
            Self::BitDepth(test) => track
                .bit_depth
                .is_some_and(|depth| test.passes(depth as f64)),
            Self::LastPlayed(test) => test.passes(track.last_played_at, now),
            Self::DateAdded(test) => test.passes(track.added_at, now),
            Self::Favorite { value } => track.favorite == *value,
            Self::Key(_) | Self::Genre(_) | Self::Format(_) => self.matches(track, now),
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

fn key_matches(test: &KeyTest, wanted: CamelotKey, actual: Option<&str>) -> bool {
    let actual = actual.and_then(CamelotKey::parse);
    match test {
        KeyTest::Is(_) => actual == Some(wanted),
        KeyTest::IsNot(_) => actual != Some(wanted),
        KeyTest::CompatibleWith(_) => actual.is_some_and(|key| wanted.is_compatible(key)),
    }
}

/// "Is" compares whole genres, so spellings and aliases of one genre match each other.
/// "Contains" looks inside the tag text, so `rock` finds `J-Rock`.
fn genre_matches(test: &TextTest, wanted: &WantedGenre, raw: &str) -> bool {
    let has_genre = || {
        statistic_genres(raw)
            .iter()
            .any(|genre| wanted.genres.contains(&genre.key))
    };
    let contains = || {
        !wanted.text.is_empty()
            && split_genres(raw)
                .iter()
                .any(|genre| genre_key(genre).contains(&wanted.text))
    };
    match test {
        TextTest::Is(_) => has_genre(),
        TextTest::IsNot(_) => !has_genre(),
        TextTest::Contains(_) => contains(),
        TextTest::NotContains(_) => !contains(),
    }
}

fn format_matches(test: &TextTest, wanted: &str, format: &str) -> bool {
    let actual = format.trim().to_lowercase();
    match test {
        TextTest::Is(_) => actual == wanted,
        TextTest::IsNot(_) => actual != wanted,
        TextTest::Contains(_) => actual.contains(wanted),
        TextTest::NotContains(_) => !actual.contains(wanted),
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

    /// Whether the track belongs in the playlist at `now` (Unix seconds), before the limit.
    pub fn matches(&self, track: &SmartTrack<'_>, now: i64) -> bool {
        self.prepared()(track, now)
    }

    /// The rules as one test, with their values parsed.
    fn prepared(&self) -> impl Fn(&SmartTrack<'_>, i64) -> bool + '_ {
        let rules: Vec<PreparedRule<'_>> = self.rules.iter().map(PreparedRule::new).collect();
        move |track, now| {
            rules.is_empty()
                || match self.match_mode {
                    MatchMode::All => rules.iter().all(|rule| rule.matches(track, now)),
                    MatchMode::Any => rules.iter().any(|rule| rule.matches(track, now)),
                }
        }
    }

    /// The ids of the playlist's tracks in playlist order. `tracks` is in library order, which
    /// breaks ties and is kept when there is no sort.
    pub fn select(&self, tracks: &[SmartTrack<'_>], now: i64) -> Vec<i64> {
        let matches = self.prepared();
        let mut picked: Vec<&SmartTrack<'_>> =
            tracks.iter().filter(|track| matches(track, now)).collect();
        if let Some(sort) = self.sort {
            match sort.field {
                SmartSortField::Random => {
                    let day = (now / SECONDS_PER_DAY) as u64;
                    picked.sort_by_cached_key(|track| {
                        SplitMix64::new(day ^ track.id as u64).next_u64()
                    });
                }
                SmartSortField::Title => sort_by_text(&mut picked, sort, |track| track.title),
                SmartSortField::Artist => sort_by_text(&mut picked, sort, |track| track.artist),
                _ => picked.sort_by(|a, b| compare(sort, a, b)),
            }
        }
        let limit = self.limit.map_or(usize::MAX, |limit| limit as usize);
        picked
            .into_iter()
            .take(limit)
            .map(|track| track.id)
            .collect()
    }
}

/// Sorts by a text ignoring case, blank ones last. Each text is folded once, not once per comparison.
fn sort_by_text<'a>(
    tracks: &mut Vec<&SmartTrack<'a>>,
    sort: SmartSort,
    text: impl Fn(&SmartTrack<'a>) -> &'a str,
) {
    let mut keyed: Vec<_> = std::mem::take(tracks)
        .into_iter()
        .map(|track| {
            let text = text(track).trim();
            ((!text.is_empty()).then(|| text.to_lowercase()), track)
        })
        .collect();
    keyed.sort_by(|(a, _), (b, _)| missing_last(a.as_ref(), b.as_ref(), |o| sort.directed(o)));
    tracks.extend(keyed.into_iter().map(|(_, track)| track));
}

impl SmartSort {
    fn directed(self, ordering: Ordering) -> Ordering {
        if self.descending {
            ordering.reverse()
        } else {
            ordering
        }
    }
}

/// The fields that are numbers; [`SmartRules::select`] sorts by the others itself.
fn compare(sort: SmartSort, a: &SmartTrack<'_>, b: &SmartTrack<'_>) -> Ordering {
    let time = |value: Option<i64>| value.filter(|at| *at > 0);
    let positive = |value: i64| (value > 0).then_some(value);
    let by = |ordering: Ordering| sort.directed(ordering);
    match sort.field {
        SmartSortField::PlayCount => by(a.play_count.cmp(&b.play_count)),
        SmartSortField::LastPlayed => {
            missing_last(time(a.last_played_at), time(b.last_played_at), by)
        }
        SmartSortField::Rating => missing_last(positive(a.rating), positive(b.rating), by),
        // Tempos are compared as the whole numbers the library shows.
        SmartSortField::Bpm => {
            let tempo = |bpm: Option<f64>| bpm.filter(|v| *v > 0.0).map(|v| v.round() as i64);
            missing_last(tempo(a.bpm), tempo(b.bpm), by)
        }
        SmartSortField::DateAdded => missing_last(time(a.added_at), time(b.added_at), by),
        SmartSortField::Title | SmartSortField::Artist | SmartSortField::Random => Ordering::Equal,
    }
}

fn missing_last<T: Ord>(a: Option<T>, b: Option<T>, by: impl Fn(Ordering) -> Ordering) -> Ordering {
    match (a, b) {
        (Some(a), Some(b)) => by(a.cmp(&b)),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    }
}
