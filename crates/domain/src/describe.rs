//! "Describe a playlist": turns a sentence such as "30 favourite jazz songs, rainy night" into
//! smart playlist rules plus the words left to match by sound.
//!
//! The recognised phrases are English, like the sound model's.

use crate::genre::{genre_key, statistic_genres};
use crate::similarity::rank_by_similarity;
use crate::smart_playlist::{
    DateTest, MatchMode, NumberTest, SmartRule, SmartRules, SmartSort, SmartSortField, SmartTrack,
    TextTest,
};
use std::collections::{HashMap, HashSet};

/// Songs in a described playlist when the description names no number.
pub const DEFAULT_SIZE: usize = 25;
const MAX_SIZE: usize = 200;
/// Most songs by one artist, while others are available.
const MAX_PER_ARTIST: usize = 3;
/// Half-width of the tempo window around "120 bpm".
const BPM_AROUND: f64 = 5.0;
/// A genre name is at most this many words ("drum and bass").
const GENRE_WORDS: usize = 3;
/// How many words "songs" may follow its number by: "30 favourite jazz songs".
const COUNT_REACH: usize = 4;
/// Words that rule out what follows: "no rock", "without jazz or soul".
const NEGATIONS: &[&str] = &["no", "not", "without"];

/// Words that say nothing about how music sounds.
const FILLER: &[&str] = &[
    "a", "all", "an", "and", "are", "by", "for", "from", "give", "i", "in", "list", "make", "me",
    "mix", "music", "my", "of", "on", "only", "or", "play", "playlist", "please", "some", "song",
    "songs", "that", "the", "to", "track", "tracks", "with",
];

/// What a description asks for.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlaylistRequest {
    /// Genres named in the description; a track needs one of them.
    pub genres: Vec<SmartRule>,
    /// Everything else a track must satisfy.
    pub rules: Vec<SmartRule>,
    pub sort: Option<SmartSort>,
    pub size: usize,
    /// The phrases that became filters, as typed.
    pub understood: Vec<String>,
    /// What to match by sound. Empty when the filters say everything.
    pub sound: String,
}

fn phrase_rule(phrase: &str) -> Option<(SmartRule, Option<SmartSortField>)> {
    use SmartRule::{BitDepth, DateAdded, Favorite, Format, LastPlayed, PlayCount, Rating};
    let favorite = || (Favorite { value: true }, None);
    let rule = match phrase {
        "favorite" | "favorites" | "favourite" | "favourites" | "liked" | "loved" => favorite(),
        "never played" | "unplayed" | "not played yet" => (PlayCount(NumberTest::Is(0.0)), None),
        "most played" | "on repeat" => (
            PlayCount(NumberTest::AtLeast(1.0)),
            Some(SmartSortField::PlayCount),
        ),
        "recently added" | "newly added" | "added this month" => {
            (DateAdded(DateTest::WithinDays(30)), None)
        }
        "added this week" => (DateAdded(DateTest::WithinDays(7)), None),
        "recently played" | "played recently" => (LastPlayed(DateTest::WithinDays(14)), None),
        "forgotten" | "not played lately" | "not heard lately" => {
            (LastPlayed(DateTest::NotWithinDays(90)), None)
        }
        "top rated" | "highly rated" | "best rated" => (Rating(NumberTest::AtLeast(4.0)), None),
        "lossless" => (BitDepth(NumberTest::AtLeast(16.0)), None),
        "hi-res" | "hires" | "hi res" => (BitDepth(NumberTest::AtLeast(24.0)), None),
        "flac" => (Format(TextTest::Is("FLAC".to_string())), None),
        _ => return None,
    };
    Some(rule)
}

fn number(word: &str) -> Option<f64> {
    word.parse::<u32>().ok().map(f64::from)
}

/// Builds a one-sided tempo test from the number in the description.
type Comparison = fn(f64) -> NumberTest;

/// A tempo phrase starting at `words[0]`: the test and how many words it took.
fn tempo(words: &[&str]) -> Option<(NumberTest, usize)> {
    let word = |i: usize| words.get(i).copied().unwrap_or_default();
    let is_bpm = |i: usize| word(i) == "bpm";

    let comparison: Option<(Comparison, usize)> = match (word(0), word(1)) {
        ("over" | "above", _) => Some((NumberTest::AtLeast, 1)),
        ("under" | "below", _) => Some((NumberTest::AtMost, 1)),
        ("faster", "than") => Some((NumberTest::AtLeast, 2)),
        ("slower", "than") => Some((NumberTest::AtMost, 2)),
        _ => None,
    };
    if let Some((test, at)) = comparison {
        let value = number(word(at))?;
        return is_bpm(at + 1).then(|| (test(value), at + 2));
    }
    if let Some((low, high)) = word(0).split_once('-') {
        let range = NumberTest::Between(number(low)?, number(high)?);
        return is_bpm(1).then_some((range, 2));
    }
    let value = number(word(0))?;
    if word(1) == "to" && is_bpm(3) {
        return Some((NumberTest::Between(value, number(word(2))?), 4));
    }
    is_bpm(1).then(|| {
        let around = NumberTest::Between(value - BPM_AROUND, value + BPM_AROUND);
        (around, 2)
    })
}

/// The library genre named at the start of `words`, longest name first, and how many words it took.
fn named_genre<'a>(
    words: &[&str],
    genres: &'a HashMap<String, String>,
) -> Option<(&'a String, usize)> {
    (1..=words.len().min(GENRE_WORDS)).rev().find_map(|length| {
        let key = genre_key(&words[..length].concat());
        genres.get(&key).map(|name| (name, length))
    })
}

/// The rule keeping out what `words` start with (a genre or favourites), and how many words it took.
fn ruled_out(words: &[&str], genres: &HashMap<String, String>) -> Option<(SmartRule, usize)> {
    if let Some((name, length)) = named_genre(words, genres) {
        return Some((SmartRule::Genre(TextTest::IsNot(name.clone())), length));
    }
    let (rule, _) = phrase_rule(words.first()?)?;
    matches!(rule, SmartRule::Favorite { .. }).then_some((SmartRule::Favorite { value: false }, 1))
}

/// Reads a description. `library_genres` are the genre fields found in the library: only those
/// can be asked for as a genre.
pub fn read_description<'a>(
    description: &str,
    library_genres: impl IntoIterator<Item = &'a str>,
) -> PlaylistRequest {
    let genres: HashMap<String, String> = library_genres
        .into_iter()
        .flat_map(statistic_genres)
        .map(|genre| (genre.key, genre.name))
        .collect();
    let lowered = description.to_lowercase();
    let words: Vec<&str> = lowered
        .split(|c: char| c.is_whitespace() || ",.;:!?\"()".contains(c))
        .filter(|word| !word.is_empty())
        .collect();

    let mut request = PlaylistRequest {
        size: DEFAULT_SIZE,
        ..PlaylistRequest::default()
    };
    let mut sound: Vec<&str> = Vec::new();
    let mut has_sound_words = false;
    let mut at = 0;
    while at < words.len() {
        let rest = &words[at..];
        if let Some((test, used)) = tempo(rest) {
            request.rules.push(SmartRule::Bpm(test));
            request.understood.push(rest[..used].join(" "));
            at += used;
            continue;
        }
        if let Ok(count) = rest[0].parse::<usize>() {
            let noun = rest[1..]
                .iter()
                .take(COUNT_REACH)
                .position(|word| matches!(*word, "songs" | "tracks"));
            if let Some(between) = noun {
                request.size = count.clamp(1, MAX_SIZE);
                // The noun goes too when it is right there; otherwise the words before it are read.
                at += if between == 0 { 2 } else { 1 };
                continue;
            }
        }
        if NEGATIONS.contains(&rest[0]) {
            let mut used = 0;
            let mut next = 1;
            while let Some((rule, length)) = ruled_out(&rest[next..], &genres) {
                used = next + length;
                if !request.rules.contains(&rule) {
                    request.rules.push(rule);
                    let what = rest[next..used].join(" ");
                    request.understood.push(format!("{} {what}", rest[0]));
                }
                // "no rock or soul" rules out both.
                if !matches!(rest.get(used), Some(&("or" | "nor"))) {
                    break;
                }
                next = used + 1;
            }
            if used > 0 {
                at += used;
                continue;
            }
        }
        // Longest phrase first, so "not played lately" is not read word by word.
        let phrase = (1..=rest.len().min(3)).rev().find_map(|length| {
            let text = rest[..length].join(" ");
            phrase_rule(&text).map(|rule| (text, rule, length))
        });
        if let Some((text, (rule, sort), length)) = phrase {
            if !request.rules.contains(&rule) {
                request.rules.push(rule);
            }
            if let Some(field) = sort {
                request.sort = Some(SmartSort {
                    field,
                    descending: true,
                });
            }
            request.understood.push(text);
            at += length;
            continue;
        }
        if let Some((name, length)) = named_genre(rest, &genres) {
            let rule = SmartRule::Genre(TextTest::Is(name.clone()));
            if !request.genres.contains(&rule) {
                request.genres.push(rule);
                request.understood.push(rest[..length].join(" "));
            }
            // A genre also helps the sound match.
            sound.extend_from_slice(&rest[..length]);
            at += length;
            continue;
        }
        has_sound_words |= !FILLER.contains(&rest[0]);
        sound.push(rest[0]);
        at += 1;
    }
    if has_sound_words {
        request.sound = sound.join(" ");
    }
    request
}

impl PlaylistRequest {
    pub fn has_filters(&self) -> bool {
        !self.genres.is_empty() || !self.rules.is_empty()
    }

    /// Every track that passes the filters, in the order asked for (shuffled by default).
    fn filtered(&self, tracks: &[SmartTrack<'_>], now: i64) -> Vec<i64> {
        let in_genre: Option<HashSet<i64>> = (!self.genres.is_empty()).then(|| {
            let any_genre = SmartRules {
                match_mode: MatchMode::Any,
                rules: self.genres.clone(),
                ..SmartRules::default()
            };
            any_genre.select(tracks, now).into_iter().collect()
        });
        let rules = SmartRules {
            match_mode: MatchMode::All,
            rules: self.rules.clone(),
            sort: self.sort.or(Some(SmartSort {
                field: SmartSortField::Random,
                descending: false,
            })),
            limit: None,
        };
        let mut ids = rules.select(tracks, now);
        if let Some(in_genre) = in_genre {
            ids.retain(|id| in_genre.contains(id));
        }
        ids
    }
}

/// Whether the sound words of a description could be used.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SoundMatch {
    Used,
    /// The description was all filters, or they let no track through.
    NotNeeded,
    /// The text model is not installed.
    NoModel,
    /// No matching track has been analysed yet.
    NoAnalysis,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DescribedPlaylist {
    pub track_ids: Vec<i64>,
    pub sound: SoundMatch,
}

/// Picks the tracks for a request. `target` is the embedding of [`PlaylistRequest::sound`],
/// when the text model could make one; `embeddings` are those of the analysed tracks.
///
/// Without a usable sound match the filters decide alone, and a description with no filters
/// finds nothing rather than something random.
pub fn pick_tracks(
    request: &PlaylistRequest,
    tracks: &[SmartTrack<'_>],
    target: Option<&[f32]>,
    embeddings: &[(i64, Vec<f32>)],
    now: i64,
) -> DescribedPlaylist {
    let filtered = request.filtered(tracks, now);
    let by_filters = |sound| DescribedPlaylist {
        track_ids: if request.has_filters() {
            varied(&filtered, tracks, request.size)
        } else {
            Vec::new()
        },
        sound,
    };
    // With nothing past the filters, neither the model nor more analysis would help.
    if request.sound.is_empty() || (request.has_filters() && filtered.is_empty()) {
        return by_filters(SoundMatch::NotNeeded);
    }
    let Some(target) = target else {
        return by_filters(SoundMatch::NoModel);
    };
    let wanted: HashSet<i64> = filtered.iter().copied().collect();
    let ranked: Vec<i64> = rank_by_similarity(
        target,
        embeddings
            .iter()
            .filter(|(id, _)| wanted.contains(id))
            .map(|(id, e)| (*id, e.as_slice())),
    )
    .into_iter()
    .map(|(id, _)| id)
    .collect();
    if ranked.is_empty() {
        return by_filters(SoundMatch::NoAnalysis);
    }
    DescribedPlaylist {
        track_ids: varied(&ranked, tracks, request.size),
        sound: SoundMatch::Used,
    }
}

/// The first `size` ids, holding back an artist's fourth song while others can take its place.
fn varied(ids: &[i64], tracks: &[SmartTrack<'_>], size: usize) -> Vec<i64> {
    let artists: HashMap<i64, String> = tracks
        .iter()
        .map(|track| (track.id, track.artist.to_lowercase()))
        .collect();
    let mut per_artist: HashMap<&str, usize> = HashMap::new();
    let mut picks = Vec::new();
    let mut held_back = Vec::new();
    for id in ids {
        if picks.len() == size {
            break;
        }
        let artist = artists.get(id).map(String::as_str).unwrap_or_default();
        let taken = per_artist.entry(artist).or_default();
        if *taken == MAX_PER_ARTIST {
            held_back.push(*id);
            continue;
        }
        *taken += 1;
        picks.push(*id);
    }
    let missing = size - picks.len();
    picks.extend(held_back.into_iter().take(missing));
    picks
}
