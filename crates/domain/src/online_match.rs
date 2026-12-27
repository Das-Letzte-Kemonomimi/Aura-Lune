//! Whether a song or an album of an online service is one the library already has.
//!
//! The rules lean to "no": a mark that is missing costs little, a wrong one misleads. So only
//! words that are known to say nothing about the recording are dropped from a title, and every
//! other word, such as "live", "remix" or "karaoke", has to be on both sides.

use crate::album_grouping::{UNKNOWN_ARTIST, album_title_key, is_various_artists};
use crate::artist_credit::{artist_match_key, fold_title_for_match, primary_artist_name};
use unicode_normalization::UnicodeNormalization;

/// How far apart the two lengths of one recording can be. Online lengths are whole seconds.
pub const ONLINE_MAX_DURATION_DELTA_MS: u64 = 3_000;

/// What a service writes beside the artists to say what a result is.
const KIND_WORDS: &[&str] = &[
    "song", "video", "album", "ep", "single", "playlist", "artist",
];

/// Words that say how a song is presented, not which recording it is.
const NOISE_WORDS: &[&str] = &[
    "official",
    "music",
    "video",
    "audio",
    "lyric",
    "lyrics",
    "visualizer",
    "visualiser",
    "mv",
    "hd",
    "hq",
    "4k",
    "explicit",
    "remaster",
    "remastered",
];

/// Noise only beside another noise word: "(Music)" alone may be part of the name.
const WEAK_NOISE_WORDS: &[&str] = &["official", "music"];

/// These start the names of guests, which are not part of the title.
const FEATURE_WORDS: &[&str] = &["feat", "ft", "featuring"];

/// Beside the names of guests, these name another recording, so the text has to stay.
const VERSION_WORDS: &[&str] = &[
    "acoustic",
    "cover",
    "demo",
    "edit",
    "instrumental",
    "karaoke",
    "live",
    "mix",
    "part",
    "pt",
    "remix",
    "remixed",
    "slowed",
    "sped",
    "stripped",
    "unplugged",
    "version",
];

/// An album with such a word holds other performances of songs, under the same titles.
const PERFORMANCE_ALBUM_WORDS: &[&str] = &[
    "live",
    "vivo",
    "unplugged",
    "karaoke",
    "instrumental",
    "instrumentals",
    "acapella",
    "acappella",
    "cappella",
    "tribute",
];

const BRACKETS: &[(char, char)] = &[('(', ')'), ('[', ']'), ('{', '}'), ('【', '】')];

const DASHES: &[&str] = &[" - ", " – ", " — "];

fn words(text: &str) -> Vec<String> {
    text.to_lowercase()
        .replace("m/v", "mv")
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_string)
        .collect()
}

fn is_year(word: &str) -> bool {
    word.len() == 4 && word.parse::<u16>().is_ok_and(|n| (1900..2100).contains(&n))
}

/// Whether the inside of a bracket, or the part after a dash, can be dropped from a title.
fn is_noise(text: &str) -> bool {
    let words = words(text);
    let is = |list: &[&str], word: &String| list.contains(&word.as_str());
    let Some(first) = words.first() else {
        return false;
    };
    if is(FEATURE_WORDS, first) {
        // A bracket after the guests, such as "(Ao Vivo)", says something else about the song.
        let bracket = |c| BRACKETS.iter().any(|(open, _)| *open == c);
        return words.len() > 1
            && !text.contains(bracket)
            && !words.iter().any(|word| is(VERSION_WORDS, word));
    }
    let remaster = words.iter().any(|word| word.starts_with("remaster"));
    words
        .iter()
        .all(|word| is(NOISE_WORDS, word) || (remaster && is_year(word)))
        && words
            .iter()
            .any(|word| is(NOISE_WORDS, word) && !is(WEAK_NOISE_WORDS, word))
}

/// Whether the inside of a bracket only says what kind of video this is, such as "Official Video"
/// or "4K Remaster". Guests and "2011 Remaster" say something about the song and are none of that.
fn is_video_label(text: &str) -> bool {
    const PICTURE_WORDS: &[&str] = &["video", "visualizer", "visualiser", "mv", "hd", "hq", "4k"];
    let words = words(text);
    let has = |list: &[&str]| words.iter().any(|word| list.contains(&word.as_str()));
    is_noise(text)
        && !words
            .first()
            .is_some_and(|word| FEATURE_WORDS.contains(&word.as_str()))
        && (has(PICTURE_WORDS) || !words.iter().any(|word| word.starts_with("remaster")))
}

/// The artist and the title of an online video that is not filed as a song. Its title usually names
/// both, as in "Artist - Song (Official Video)", while `uploader` may be a label or a fan. Without
/// such a title there is no artist here, and the uploader is the best guess left.
pub fn video_song(title: &str, uploader: Option<&str>) -> (Option<String>, String) {
    let tidy = |text: &str| text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut clean = tidy(&drop_blocks(title, is_video_label));
    while let Some((head, tail)) = split_at_dash(&clean, true)
        && is_video_label(tail)
        && !head.trim().is_empty()
    {
        clean = head.trim().to_string();
    }
    if clean.is_empty() {
        return (None, title.trim().to_string());
    }
    let Some((head, tail)) = split_at_dash(&clean, false) else {
        return (None, clean);
    };
    let (head, tail) = (head.trim(), tail.trim());
    // "03 - Song" is a number, not an artist.
    if head.is_empty() || tail.is_empty() || head.bytes().all(|b| b.is_ascii_digit()) {
        return (None, clean);
    }
    // "Song - Live at Wembley" and "Song - 2011 Remaster" name no artist either.
    let tail_words = words(tail);
    let is_version = is_noise(tail)
        || tail_words
            .first()
            .is_some_and(|word| VERSION_WORDS.contains(&word.as_str()))
        || tail_words
            .last()
            .is_some_and(|word| VERSION_WORDS.contains(&word.as_str()));
    let by_uploader =
        |name: &str| uploader.is_some_and(|who| artist_match_key(who) == artist_match_key(name));
    if by_uploader(tail) && !by_uploader(head) {
        return (Some(tail.to_string()), head.to_string());
    }
    if is_version && !by_uploader(head) {
        return (None, clean);
    }
    (Some(head.to_string()), tail.to_string())
}

/// The channel name without what YouTube adds to the channels it makes for artists.
pub fn channel_artist(channel: &str) -> &str {
    let name = channel.trim();
    name.strip_suffix(" - Topic").unwrap_or(name).trim()
}

fn drop_noise_blocks(text: &str) -> String {
    drop_blocks(text, is_noise)
}

/// `text` without the brackets whose inside is `unwanted`.
fn drop_blocks(text: &str, unwanted: fn(&str) -> bool) -> String {
    let mut kept = String::with_capacity(text.len());
    let mut rest = text;
    while let Some((start, open, close)) = rest.char_indices().find_map(|(at, c)| {
        let (open, close) = BRACKETS.iter().find(|(open, _)| *open == c)?;
        Some((at, *open, *close))
    }) {
        let inner = start + open.len_utf8();
        let mut depth = 1;
        let end = rest[inner..].char_indices().find_map(|(at, c)| {
            if c == open {
                depth += 1;
            } else if c == close {
                depth -= 1;
            }
            (depth == 0).then_some(inner + at)
        });
        // A bracket that never closes is text like any other.
        let Some(end) = end else {
            kept.push_str(&rest[..inner]);
            rest = &rest[inner..];
            continue;
        };
        let after = end + close.len_utf8();
        if unwanted(&rest[inner..end]) {
            kept.push_str(&rest[..start]);
            kept.push(' ');
        } else {
            kept.push_str(&rest[..after]);
        }
        rest = &rest[after..];
    }
    kept.push_str(rest);
    kept
}

/// The text before and after the first or last dash that stands between spaces.
fn split_at_dash(text: &str, last: bool) -> Option<(&str, &str)> {
    let found = DASHES.iter().filter_map(|dash| {
        let at = if last {
            text.rfind(dash)?
        } else {
            text.find(dash)?
        };
        Some((at, dash.len()))
    });
    let (at, len) = if last { found.max()? } else { found.min()? };
    Some((&text[..at], &text[at + len..]))
}

/// `title` without what only says how it is presented: "(Official Video)", "[4K Remaster]",
/// " - Remastered 2011", "(feat. X)" and the like.
pub fn strip_noise(title: &str) -> String {
    let title: String = title.nfkc().collect();
    let mut kept = drop_noise_blocks(&title);
    while let Some((head, tail)) = split_at_dash(kept.trim_end(), true) {
        if head.trim().is_empty() || !is_noise(tail) {
            break;
        }
        kept.truncate(head.len());
    }
    kept.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The words of `text` in order, without case, accents and punctuation.
pub(crate) fn words_key(text: &str) -> String {
    fold_title_for_match(text)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// The identity of a song or album title. Unlike an artist's, the order of its words counts.
pub fn song_title_key(title: &str) -> String {
    let plain = strip_noise(title);
    let key = words_key(&plain);
    if !key.is_empty() {
        key
    } else if plain.is_empty() {
        // A title of noise only.
        album_title_key(title)
    } else {
        // A title of symbols only.
        album_title_key(&plain)
    }
}

/// Whether `text` says how often something was played, such as "2.1B views".
pub fn is_play_count(text: &str) -> bool {
    let mut words = text.split_whitespace();
    let number = words
        .next()
        .is_some_and(|word| word.starts_with(|c: char| c.is_ascii_digit()));
    number
        && words.next_back().is_some_and(|word| {
            ["view", "views", "play", "plays"].contains(&word.to_ascii_lowercase().as_str())
        })
}

fn is_no_artist(text: &str) -> bool {
    text.is_empty()
        || KIND_WORDS.contains(&text.to_lowercase().as_str())
        || is_year(text)
        || is_play_count(text)
}

fn split_each<'a>(pieces: &[&'a str], separators: [&str; 2]) -> Vec<&'a str> {
    separators
        .iter()
        .fold(pieces.to_vec(), |pieces, separator| {
            pieces
                .iter()
                .flat_map(|piece| piece.split(separator))
                .collect()
        })
}

/// Every name the artist text of an online item may stand for: the text as a whole, its first
/// credit and each of its pieces. Services join several artists, and other details, into one line.
pub fn online_artists(text: &str) -> Vec<String> {
    const JOINS: [&str; 2] = [", ", " & "];
    let parts = split_each(&[text.trim()], [" • ", " · "]);
    // A name can hold a join itself, as "Tyler, The Creator" does: so also everything of a part
    // up to each of its joins.
    let runs = parts.iter().flat_map(|part| {
        let ends = JOINS.iter().flat_map(|join| part.match_indices(join));
        ends.map(|(at, _)| &part[..at]).chain([*part])
    });
    let mut names: Vec<String> = Vec::new();
    let all = std::iter::once(text)
        .chain(runs)
        .chain(split_each(&parts, JOINS));
    for piece in all.map(str::trim).filter(|piece| !is_no_artist(piece)) {
        for name in [piece.to_string(), primary_artist_name(piece)] {
            if !is_no_artist(&name) && !names.contains(&name) {
                names.push(name);
            }
        }
    }
    names
}

/// The identity of an artist who can be matched: none for unknown and various artists.
pub(crate) fn artist_key(name: &str) -> Option<String> {
    let key = artist_match_key(name);
    let named = !key.is_empty()
        && !is_various_artists(name)
        && key != artist_match_key(UNKNOWN_ARTIST)
        && key != "unknown";
    named.then_some(key)
}

fn push_new<T: PartialEq>(list: &mut Vec<T>, item: T) {
    if !list.contains(&item) {
        list.push(item);
    }
}

/// The `(artist key, title key)` pairs an online song can be looked up by. A video upload names
/// its artist in the title, as in "Artist - Song".
pub fn wanted_pairs(title: &str, subtitle: Option<&str>) -> Vec<(String, String)> {
    let mut pairs = Vec::new();
    let mut add = |artists: &str, title_key: String| {
        for artist in online_artists(artists) {
            if let Some(artist) = artist_key(&artist)
                && !title_key.is_empty()
            {
                push_new(&mut pairs, (artist, title_key.clone()));
            }
        }
    };
    if let Some(subtitle) = subtitle {
        add(subtitle, song_title_key(title));
    }
    if let Some((artist, song)) = split_at_dash(&strip_noise(title), false) {
        add(artist, song_title_key(song));
    }
    pairs
}

fn has_performance_word(album_key: Option<&str>) -> bool {
    album_key.is_some_and(|album| {
        album
            .split_whitespace()
            .any(|word| PERFORMANCE_ALBUM_WORDS.contains(&word))
    })
}

fn album_key(album: Option<&str>) -> Option<String> {
    album.map(words_key).filter(|key| !key.is_empty())
}

/// An online song, made ready to be compared with the library's.
#[derive(Debug, Clone)]
pub struct WantedSong {
    pairs: Vec<(String, String)>,
    titles: Vec<String>,
    album: Option<String>,
    duration_ms: Option<u64>,
}

impl WantedSong {
    pub fn new(
        title: &str,
        subtitle: Option<&str>,
        album: Option<&str>,
        duration_ms: Option<u64>,
    ) -> Self {
        let plain = strip_noise(title);
        let mut titles = Vec::new();
        push_new(&mut titles, title.trim().to_string());
        push_new(&mut titles, plain.clone());
        if let Some((_, song)) = split_at_dash(&plain, false) {
            push_new(&mut titles, song.trim().to_string());
        }
        Self {
            pairs: wanted_pairs(title, subtitle),
            titles,
            album: album_key(album),
            duration_ms: duration_ms.filter(|ms| *ms > 0),
        }
    }

    /// Whether any library song can be this one: not without an artist and a length.
    pub fn can_match(&self) -> bool {
        !self.pairs.is_empty() && self.duration_ms.is_some()
    }

    /// The keys of the artists to look for.
    pub fn artist_keys(&self) -> impl Iterator<Item = &str> {
        self.pairs.iter().map(|(artist, _)| artist.as_str())
    }

    /// The keys a library title has to have one of.
    pub fn title_keys(&self) -> impl Iterator<Item = &str> {
        self.pairs.iter().map(|(_, title)| title.as_str())
    }

    /// Titles as a file may spell them, to find songs whose artists are not sorted out yet.
    pub fn titles(&self) -> &[String] {
        &self.titles
    }
}

/// A library song, made ready to be compared.
#[derive(Debug, Clone)]
pub struct LibrarySong {
    id: i64,
    title: String,
    artists: Vec<String>,
    album: Option<String>,
    duration_ms: u64,
}

impl LibrarySong {
    /// `artist` is the file's tag, `credited` the primary artist the library sorted it under.
    pub fn new(
        id: i64,
        title: &str,
        artist: &str,
        credited: Option<&str>,
        album: Option<&str>,
        duration_ms: i64,
    ) -> Self {
        let artists = [Some(primary_artist_name(artist).as_str()), credited]
            .into_iter()
            .flatten()
            .filter_map(artist_key)
            .collect();
        Self {
            id,
            title: song_title_key(title),
            artists,
            album: album_key(album),
            duration_ms: u64::try_from(duration_ms).unwrap_or(0),
        }
    }

    pub fn title_key(&self) -> &str {
        &self.title
    }
}

/// The library song that is `wanted`: the same title and artist, at most
/// [`ONLINE_MAX_DURATION_DELTA_MS`] apart, and not one side from a live or similar album. Of
/// several copies, the one of the same album wins, then the one closest in length.
pub fn pick_library_song<'a>(
    wanted: &WantedSong,
    songs: impl IntoIterator<Item = &'a LibrarySong>,
) -> Option<i64> {
    let duration = wanted.duration_ms?;
    let performance = has_performance_word(wanted.album.as_deref());
    songs
        .into_iter()
        .filter(|song| {
            song.duration_ms > 0
                && song.duration_ms.abs_diff(duration) <= ONLINE_MAX_DURATION_DELTA_MS
                && has_performance_word(song.album.as_deref()) == performance
                && wanted
                    .pairs
                    .iter()
                    .any(|(artist, title)| *title == song.title && song.artists.contains(artist))
        })
        .min_by_key(|song| {
            let other_album = wanted.album.is_none() || song.album != wanted.album;
            (other_album, song.duration_ms.abs_diff(duration), song.id)
        })
        .map(|song| song.id)
}

/// An online album, made ready to be looked up.
#[derive(Debug, Clone)]
pub struct WantedAlbum {
    titles: Vec<String>,
    key: String,
    artists: Vec<String>,
}

impl WantedAlbum {
    pub fn new(title: &str, subtitle: Option<&str>) -> Self {
        let mut titles = Vec::new();
        for spelling in [title.trim().to_string(), strip_noise(title)] {
            // As SQLite's `LOWER` folds it: ASCII letters only.
            if !spelling.is_empty() {
                push_new(&mut titles, spelling.to_ascii_lowercase());
            }
        }
        let artists = subtitle
            .map(online_artists)
            .unwrap_or_default()
            .iter()
            .filter_map(|name| artist_key(name))
            .collect();
        Self {
            titles,
            key: song_title_key(title),
            artists,
        }
    }

    /// Titles as a library may spell them, trimmed and in the lower case of SQLite, to find
    /// albums whose artists are not sorted out yet.
    pub fn titles(&self) -> &[String] {
        &self.titles
    }

    /// The keys of the artists whose albums to look through.
    pub fn artist_keys(&self) -> impl Iterator<Item = &str> {
        self.artists.iter().map(String::as_str)
    }

    /// Whether a library album with this [`song_title_key`] has the online album's title.
    pub fn is_titled(&self, key: &str) -> bool {
        self.key == key
    }

    /// Whether an album of this album artist is by one of the online album's artists.
    pub fn is_by(&self, album_artist: &str) -> bool {
        [album_artist.to_string(), primary_artist_name(album_artist)]
            .iter()
            .filter_map(|name| artist_key(name))
            .any(|key| self.artists.contains(&key))
    }
}
