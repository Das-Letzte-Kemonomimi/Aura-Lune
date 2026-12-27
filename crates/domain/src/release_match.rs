//! Which store entry is the release of a song from YouTube.
//!
//! Upload titles carry more than the name of the song: guests, the voice bank, a translation or
//! the artist. The rules lean to "no": YouTube's own picture is better than a wrong cover.

use crate::artist_credit::artist_match_key;
use crate::online_match::{artist_key, online_artists, strip_noise, video_song, words_key};
use std::collections::BTreeSet;
use unicode_normalization::UnicodeNormalization;

/// How far the length of a video can be from that of its release: videos have intros and outros.
pub const RELEASE_MAX_DURATION_DELTA_MS: u64 = 15_000;

/// Up to this difference two lengths count as the same.
const SAME_LENGTH_DELTA_MS: u64 = 3_000;

/// Searches per song and store, at most.
const MAX_QUERIES: usize = 2;

/// Words that name another recording of a song, by the kind of recording.
const VERSION_WORDS: &[(&str, &str)] = &[
    ("live", "live"),
    ("unplugged", "live"),
    ("acoustic", "acoustic"),
    ("remix", "remix"),
    ("remixed", "remix"),
    ("mix", "remix"),
    ("mashup", "remix"),
    ("cover", "cover"),
    ("covered", "cover"),
    ("selfcover", "cover"),
    ("tribute", "cover"),
    ("karaoke", "karaoke"),
    ("instrumental", "instrumental"),
    ("instrumentals", "instrumental"),
    ("inst", "instrumental"),
    ("acapella", "acapella"),
    ("acappella", "acapella"),
    ("cappella", "acapella"),
    ("nightcore", "speed"),
    ("slowed", "speed"),
    ("sped", "speed"),
    ("reverb", "speed"),
    ("8d", "speed"),
    ("demo", "demo"),
    ("edit", "edit"),
    ("arrange", "arrange"),
    ("ver", "version"),
    ("version", "version"),
];

/// The same for scripts that put no spaces between words.
const VERSION_PARTS: &[(&str, &str)] = &[
    ("ライブ", "live"),
    ("라이브", "live"),
    ("リミックス", "remix"),
    ("리믹스", "remix"),
    ("カバー", "cover"),
    ("커버", "cover"),
    ("歌ってみた", "cover"),
    ("弾いてみた", "cover"),
    ("叩いてみた", "cover"),
    ("カラオケ", "karaoke"),
    ("노래방", "karaoke"),
    ("インスト", "instrumental"),
    ("オフボーカル", "instrumental"),
    ("アレンジ", "arrange"),
    ("バージョン", "version"),
];

/// An album of such recordings holds them under the plain titles of the songs.
const PERFORMANCE_KINDS: &[&str] = &["live", "karaoke", "instrumental", "cover", "acapella"];

/// Voice banks and the spellings of their names, without spaces and in lower case.
const VOICES: &[&[&str]] = &[
    &[
        "重音テトsv",
        "重音テト",
        "kasanetetosv",
        "kasaneteto",
        "카사네테토",
    ],
    &["初音ミク", "hatsunemiku", "하츠네미쿠"],
    &["亞北ネル", "亜北ネル", "akitaneru"],
    &["鏡音リン", "kagaminerin"],
    &["鏡音レン", "kagaminelen"],
    &["巡音ルカ", "megurineluka"],
];

const FEATURE_WORDS: &[&str] = &["featuring", "feat", "ft"];

/// The store catalogue that spells names as the song's title does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoreRegion {
    Japan,
    Korea,
    Other,
}

impl StoreRegion {
    fn of(text: &str) -> Self {
        if text.chars().any(is_hangul) {
            Self::Korea
        } else if text.chars().any(is_kana_or_han) {
            Self::Japan
        } else {
            Self::Other
        }
    }

    /// The country code of the store.
    pub fn country(self) -> &'static str {
        match self {
            Self::Japan => "JP",
            Self::Korea => "KR",
            Self::Other => "US",
        }
    }

    /// The language names are asked for in.
    pub fn language(self) -> &'static str {
        match self {
            Self::Japan => "ja",
            Self::Korea => "ko",
            Self::Other => "en",
        }
    }
}

fn is_hangul(c: char) -> bool {
    matches!(c, '\u{1100}'..='\u{11FF}' | '\u{3130}'..='\u{318F}' | '\u{AC00}'..='\u{D7AF}')
}

fn is_kana_or_han(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{30FF}' | '\u{3400}'..='\u{9FFF}' | '\u{F900}'..='\u{FAFF}')
}

fn is_east_asian(text: &str) -> bool {
    text.chars().any(|c| is_hangul(c) || is_kana_or_han(c))
}

/// One spelling per character, no invisible ones, and a full-width slash as the divider it is.
fn prepare(text: &str) -> String {
    text.replace('／', " / ")
        .nfkc()
        .filter(|c| {
            !matches!(
                c,
                '\u{AD}' | '\u{200B}'..='\u{200F}' | '\u{2060}' | '\u{FEFF}'
            )
        })
        .collect::<String>()
        .trim()
        .to_string()
}

/// The identity of a title. Spaces do not count: Japanese titles are spelled with and without.
fn title_key(text: &str) -> String {
    words_key(text).replace(' ', "")
}

/// The kinds of recording a title names. `text` is prepared.
fn versions(text: &str) -> BTreeSet<&'static str> {
    let lower = text.to_lowercase();
    // "ドライブ" (drive) holds the word for "live".
    let parts = lower.replace("ドライブ", " ");
    let by_word = lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter_map(|word| VERSION_WORDS.iter().find(|(known, _)| *known == word));
    let by_part = VERSION_PARTS
        .iter()
        .filter(|(part, _)| parts.contains(part));
    by_word.chain(by_part).map(|(_, kind)| *kind).collect()
}

fn voices(text: &str) -> impl Iterator<Item = String> {
    let plain: String = text.to_lowercase().split_whitespace().collect();
    VOICES
        .iter()
        .filter(move |names| names.iter().any(|name| plain.contains(name)))
        .map(|names| names[0].to_string())
}

/// The text before the word that introduces guests, and the guests.
fn split_guests(text: &str) -> (&str, Option<&str>) {
    let lower = text.to_ascii_lowercase();
    let found = FEATURE_WORDS
        .iter()
        .flat_map(|word| lower.match_indices(word))
        .filter(|(at, word)| {
            let before = lower[..*at].chars().next_back();
            let after = lower[at + word.len()..].chars().next();
            before.is_some_and(|c| !c.is_ascii_alphanumeric())
                && after.is_some_and(|c| c == '.' || c.is_whitespace())
        })
        .min_by_key(|(at, _)| *at);
    match found {
        Some((at, word)) => (&text[..at], Some(&text[at + word.len()..])),
        None => (text, None),
    }
}

/// Who a title names beside the artist. `text` is prepared.
fn guests(text: &str) -> BTreeSet<String> {
    let mut names: BTreeSet<String> = voices(text).collect();
    for segment in segments(text) {
        let Some(listed) = split_guests(segment).1 else {
            continue;
        };
        let listed = listed.split([')', ']', '(', '[']).next().unwrap_or(listed);
        for name in online_artists(listed.trim_start_matches('.').trim()) {
            if voices(&name).next().is_none()
                && let Some(key) = artist_key(&name)
            {
                names.insert(key);
            }
        }
    }
    names
}

/// The parts between slashes that stand beside a space. "AC/DC" is one.
fn segments(text: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0;
    for (at, _) in text.match_indices('/') {
        let beside_space = text[..at].ends_with(char::is_whitespace)
            || text[at + 1..].starts_with(char::is_whitespace);
        if beside_space {
            parts.push(&text[start..at]);
            start = at + 1;
        }
    }
    parts.push(&text[start..]);
    parts
}

/// The text without the name of a voice bank at its end.
fn without_voice(text: &str) -> &str {
    let text = text.trim();
    // Cut where the rest of the text is nothing but the name.
    let cut = text.char_indices().find(|(at, _)| {
        let rest: String = text[*at..].to_lowercase().split_whitespace().collect();
        VOICES.iter().any(|names| names.contains(&rest.as_str()))
    });
    cut.map_or(text, |(at, _)| text[..at].trim_end())
}

/// The keys of every artist a text can stand for, with those of "A / B" and of a name that is
/// written in two scripts, as in "雨良 Amala".
fn artist_keys(artist: &str) -> Vec<String> {
    let mut keys = Vec::new();
    let mut add = |name: &str| {
        if let Some(key) = artist_key(name)
            && !keys.contains(&key)
        {
            keys.push(key);
        }
    };
    for segment in std::iter::once(artist).chain(segments(artist)) {
        for name in online_artists(segment) {
            add(&name);
            let (asian, latin): (Vec<&str>, Vec<&str>) = name
                .split_whitespace()
                .partition(|word| is_east_asian(word));
            if !asian.is_empty() && !latin.is_empty() {
                add(&asian.join(" "));
                add(&latin.join(" "));
            }
        }
    }
    keys
}

/// The text inside the first pair of `open` and `close`, and the text around it.
fn bracketed(text: &str, open: char, close: char) -> Option<(&str, String)> {
    let (before, rest) = text.split_once(open)?;
    let (inside, after) = rest.split_once(close)?;
    Some((inside.trim(), format!("{before} {after}")))
}

/// What to look for in a store.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReleaseQuery {
    pub artist: String,
    pub title: String,
}

/// A song from YouTube, made ready to be found in a store.
#[derive(Debug, Clone)]
pub struct WantedRelease {
    names: Vec<ReleaseQuery>,
    titles: Vec<String>,
    artists: Vec<String>,
    versions: BTreeSet<&'static str>,
    guests: BTreeSet<String>,
    duration_ms: u64,
    region: StoreRegion,
}

impl WantedRelease {
    /// None when the song cannot be told apart: without a title, an artist or a length.
    pub fn new(title: &str, artist: &str, duration_ms: u64) -> Option<Self> {
        let (title, artist) = (prepare(title), prepare(artist));
        let artists = artist_keys(&artist);
        if duration_ms == 0 || artists.is_empty() || !title.contains(char::is_alphanumeric) {
            return None;
        }
        let mut wanted = Self {
            names: Vec::new(),
            titles: Vec::new(),
            versions: versions(&title),
            guests: guests(&title),
            region: StoreRegion::of(&format!("{title} {artist}")),
            artists,
            duration_ms,
        };
        wanted.add_names(&title, &artist);
        (!wanted.names.is_empty()).then_some(wanted)
    }

    fn add_names(&mut self, title: &str, artist: &str) {
        let uploader = segments(artist)
            .into_iter()
            .map(str::trim)
            .find(|part| !part.is_empty())
            .unwrap_or(artist)
            .to_string();
        let given = self.artists.clone();

        // The upload may name its artist in the title, while the channel spells it otherwise.
        if let (Some(named), song) = video_song(title, Some(&uploader)) {
            let is_given = artist_key(&named).is_none_or(|key| given.contains(&key));
            let by = if is_given { &uploader } else { &named };
            self.add_title(&song, by, &given);
            if !is_given {
                // It may as well be a title and its translation.
                self.add_title(&named, &uploader, &given);
                self.artists.extend(artist_keys(&named));
            }
        }
        for (open, close) in [('『', '』'), ('「', '」')] {
            if let Some((inside, _)) = bracketed(title, open, close) {
                self.add_title(inside, &uploader, &given);
            }
        }
        self.add_title(title, &uploader, &given);
    }

    /// Adds the names of the song that `text` holds. `given` are the artists it is no name of.
    fn add_title(&mut self, text: &str, artist: &str, given: &[String]) {
        for segment in segments(&strip_noise(text)) {
            let (song, _) = split_guests(segment);
            let song = match song.split_once('-') {
                Some((head, tail))
                    if !tail.trim().is_empty() && given.contains(&artist_match_key(head)) =>
                {
                    tail
                }
                _ => song,
            };
            let song = without_voice(song.trim_end_matches(['(', '[', ' ']));
            self.add_name(song, artist, given);
            // A translation in brackets, as in "求&影(Q&A)".
            if let Some((inside, outside)) = bracketed(song, '(', ')')
                && is_east_asian(&outside)
                && !is_east_asian(inside)
                && versions(inside).is_empty()
            {
                self.add_name(outside.trim(), artist, given);
                self.add_name(inside, artist, given);
            }
        }
    }

    fn add_name(&mut self, song: &str, artist: &str, given: &[String]) {
        let key = title_key(song);
        if key.is_empty() || self.titles.contains(&key) || given.contains(&artist_match_key(song)) {
            return;
        }
        self.titles.push(key);
        self.names.push(ReleaseQuery {
            artist: artist.to_string(),
            title: song.trim().to_string(),
        });
    }

    /// The searches to make, the most promising first.
    pub fn queries(&self) -> &[ReleaseQuery] {
        &self.names[..self.names.len().min(MAX_QUERIES)]
    }

    pub fn region(&self) -> StoreRegion {
        self.region
    }

    /// How well a store entry fits, the lowest first. None when it is another recording.
    fn rank(&self, entry: &StoreSong) -> Option<(bool, bool, u64)> {
        let title = prepare(&entry.title);
        let gap = entry.duration_ms.abs_diff(self.duration_ms);
        if entry.duration_ms == 0 || gap > RELEASE_MAX_DURATION_DELTA_MS {
            return None;
        }
        let plain = strip_noise(&title);
        let key = title_key(split_guests(&plain).0);
        let by_artist = artist_keys(&prepare(&entry.artist))
            .iter()
            .any(|artist| self.artists.contains(artist));
        if !self.titles.contains(&key) || !by_artist || versions(&title) != self.versions {
            return None;
        }
        let guests = guests(&title);
        if !guests.is_empty() && !self.guests.is_empty() && guests.is_disjoint(&self.guests) {
            return None;
        }
        let album = prepare(&entry.album);
        let other_performance = versions(&album)
            .iter()
            .any(|kind| PERFORMANCE_KINDS.contains(kind) && !self.versions.contains(kind));
        if other_performance {
            return None;
        }
        let album = album
            .strip_suffix(" - Single")
            .or_else(|| album.strip_suffix(" - EP"))
            .unwrap_or(&album);
        let own_single = title_key(split_guests(&strip_noise(album)).0) == key;
        Some((gap > SAME_LENGTH_DELTA_MS, !own_single, gap))
    }

    /// The entry that is this song. Of several, one of the same length wins, then the single
    /// named after the song, then the one closest in length.
    pub fn pick<'a>(
        &self,
        songs: impl IntoIterator<Item = &'a StoreSong>,
    ) -> Option<&'a StoreSong> {
        songs
            .into_iter()
            .filter_map(|song| Some((self.rank(song)?, song)))
            .min_by_key(|(rank, _)| *rank)
            .map(|(_, song)| song)
    }
}

/// A song as a store lists it.
#[derive(Debug, Clone, Default)]
pub struct StoreSong {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: u64,
    pub cover_url: String,
    pub thumbnail_url: String,
}
