//! Song credits and connections: who made a song, which songs it is linked to, and which of
//! those are in the user's library.
//!
//! Pure rules only. `metadata` fills [`SongCredits`] from MusicBrainz and the host links them to
//! the library with [`link_to_library`] every time they are shown.

use crate::artist_credit::{artist_match_key, parse_artist_credits};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// Most library tracks linked to one person or connection.
const MAX_LINKED_TRACKS: usize = 50;

/// What somebody did on a song. The order is the order the UI lists them in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SongRole {
    Writer,
    Composer,
    Lyricist,
    Producer,
    Arranger,
    Remixer,
    Performer,
    Mixer,
    Engineer,
}

/// One person with one role.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SongPerson {
    pub name: String,
    pub role: SongRole,
    /// What a performer played or sang (`guitar`, `lead vocals`).
    #[serde(default)]
    pub details: Vec<String>,
}

/// How another song relates to this one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionKind {
    /// This song samples the other one.
    Samples,
    /// The other song samples this one.
    SampledBy,
    /// This song is a remix of the other one.
    RemixOf,
    /// The other song is a remix of this one.
    RemixedBy,
    /// Another artist's recording of the same composition.
    OtherVersion,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SongConnection {
    pub kind: ConnectionKind,
    pub title: String,
    pub artist: String,
}

/// Everything known about one song.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SongCredits {
    /// The MusicBrainz recording the data came from; `None` when the song was not found.
    pub recording_id: Option<String>,
    /// This recording is a cover of somebody else's song.
    #[serde(default)]
    pub is_cover: bool,
    #[serde(default)]
    pub people: Vec<SongPerson>,
    #[serde(default)]
    pub connections: Vec<SongConnection>,
}

/// The tags of a library track that credits are matched against.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LibrarySong {
    pub id: i64,
    pub title: String,
    pub artist: String,
    pub album_artist: Option<String>,
    pub composer: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LinkedPerson {
    pub name: String,
    pub role: SongRole,
    pub details: Vec<String>,
    /// Other library tracks this person performed or composed.
    pub track_ids: Vec<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LinkedConnection {
    pub kind: ConnectionKind,
    pub title: String,
    pub artist: String,
    /// The connected song in the library, if the user has it.
    pub track_ids: Vec<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct LinkedCredits {
    pub found: bool,
    pub is_cover: bool,
    pub people: Vec<LinkedPerson>,
    pub connections: Vec<LinkedConnection>,
}

/// A spelling-insensitive form of a song title. Notes about the pressing (`(Remastered 2011)`,
/// `(feat. X)`, `- 2009 Remaster`) are dropped; `(Remix)` or `(Live)` stay, because those are
/// different recordings.
pub fn title_key(title: &str) -> String {
    let title = match title.rsplit_once(" - ") {
        Some((head, tail)) if is_pressing_note(tail) => head,
        _ => title,
    };
    let mut kept = String::with_capacity(title.len());
    let mut rest = title;
    while let Some(open) = rest.find(['(', '[']) {
        let close = if rest.as_bytes()[open] == b'(' {
            ')'
        } else {
            ']'
        };
        let Some(length) = rest[open + 1..].find(close) else {
            break;
        };
        kept.push_str(&rest[..open]);
        let inner = &rest[open + 1..open + 1 + length];
        if !is_pressing_note(inner) {
            kept.push(' ');
            kept.push_str(inner);
        }
        rest = &rest[open + length + 2..];
    }
    kept.push_str(rest);

    let folded: String = kept.nfkc().collect::<String>().to_lowercase();
    folded
        .nfd()
        .filter(|c| !is_combining_mark(*c) && !matches!(c, '\'' | '’'))
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn is_pressing_note(note: &str) -> bool {
    let note = note.trim().to_lowercase();
    note.contains("remaster")
        || ["feat.", "feat ", "ft.", "featuring "]
            .iter()
            .any(|prefix| note.starts_with(prefix))
        || matches!(
            note.as_str(),
            "mono" | "stereo" | "album version" | "single version"
        )
}

/// Match keys of every name an artist or composer tag may stand for: the whole tag, its parsed
/// credits, and the parts of a list such as `A, B & C`.
pub fn name_keys(tag: &str) -> HashSet<String> {
    let mut names: Vec<String> = vec![tag.to_string()];
    for credit in parse_artist_credits(tag) {
        names.extend(
            credit
                .name
                .split([';', ',', '&', '/', '、'])
                .map(str::to_string),
        );
        names.push(credit.name);
    }
    names
        .iter()
        .map(|name| artist_match_key(name))
        .filter(|key| !key.is_empty())
        .collect()
}

fn performer_tags(song: &LibrarySong) -> impl Iterator<Item = &str> {
    std::iter::once(song.artist.as_str()).chain(song.album_artist.as_deref())
}

/// Adds the library tracks behind every person and connection. `current_id` is the track the
/// credits belong to; it is never linked to itself.
pub fn link_to_library(
    credits: &SongCredits,
    library: &[LibrarySong],
    current_id: i64,
) -> LinkedCredits {
    // Tags repeat all over a library, so each one is taken apart once, and only what the credits
    // mention is collected.
    let mut keys_of: HashMap<&str, HashSet<String>> = HashMap::new();
    let mut by_name: HashMap<String, Vec<i64>> = credits
        .people
        .iter()
        .map(|person| (artist_match_key(&person.name), Vec::new()))
        .collect();
    let mut by_title: HashMap<String, Vec<&LibrarySong>> = credits
        .connections
        .iter()
        .map(|connection| (title_key(&connection.title), Vec::new()))
        .collect();
    for song in library.iter().filter(|song| song.id != current_id) {
        if !by_name.is_empty() {
            let tags = performer_tags(song).chain(song.composer.as_deref());
            for tag in tags {
                for key in keys_of.entry(tag).or_insert_with(|| name_keys(tag)).iter() {
                    if let Some(ids) = by_name.get_mut(key)
                        && ids.last() != Some(&song.id)
                    {
                        ids.push(song.id);
                    }
                }
            }
        }
        if !by_title.is_empty()
            && let Some(songs) = by_title.get_mut(&title_key(&song.title))
        {
            songs.push(song);
        }
    }

    let people = credits
        .people
        .iter()
        .map(|person| {
            let mut track_ids = by_name
                .get(&artist_match_key(&person.name))
                .cloned()
                .unwrap_or_default();
            track_ids.truncate(MAX_LINKED_TRACKS);
            LinkedPerson {
                name: person.name.clone(),
                role: person.role,
                details: person.details.clone(),
                track_ids,
            }
        })
        .collect();

    let mut connections: Vec<LinkedConnection> = credits
        .connections
        .iter()
        .map(|connection| {
            let artists = name_keys(&connection.artist);
            let track_ids = by_title
                .get(&title_key(&connection.title))
                .into_iter()
                .flatten()
                .filter(|song| {
                    performer_tags(song).any(|tag| !name_keys(tag).is_disjoint(&artists))
                })
                .map(|song| song.id)
                .take(MAX_LINKED_TRACKS)
                .collect();
            LinkedConnection {
                kind: connection.kind,
                title: connection.title.clone(),
                artist: connection.artist.clone(),
                track_ids,
            }
        })
        .collect();
    // Songs the user can play come first within each kind.
    connections.sort_by_key(|c| (c.kind, c.track_ids.is_empty()));

    LinkedCredits {
        found: credits.recording_id.is_some(),
        is_cover: credits.is_cover,
        people,
        connections,
    }
}
