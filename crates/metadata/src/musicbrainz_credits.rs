//! Song credits and connections from MusicBrainz relationships.
//!
//! One song takes a recording search, a recording lookup and, when the composition is known, one
//! or two pages of its other recordings. All go through the client's 1 request/s limiter.

use crate::cover_io::ensure_safe_token;
use crate::cover_query;
use crate::error::MetadataError;
use crate::musicbrainz::MusicBrainzClient;
use crate::text::{clean_artist_name, urlencoding};
use domain::credits::{
    ConnectionKind, SongConnection, SongCredits, SongPerson, SongRole, name_keys, title_key,
};
use serde_json::Value;
use std::collections::HashSet;

/// Search results considered when picking the recording.
const SEARCH_LIMIT: usize = 25;
/// Length difference up to which a search result counts as the same recording.
const SAME_LENGTH_MS: u64 = 5_000;
/// Pages of 100 recordings read when looking for other versions.
const VERSION_PAGES: usize = 2;
/// Most other versions kept.
const MAX_VERSIONS: usize = 100;

impl MusicBrainzClient {
    /// Looks up who made a song and what it is connected to. A song MusicBrainz does not know
    /// gives empty credits with no `recording_id`, not an error.
    pub async fn song_credits(
        &self,
        title: &str,
        artist: &str,
        duration_ms: Option<u64>,
    ) -> Result<SongCredits, MetadataError> {
        let Some(query) = recording_query(title, artist) else {
            return Ok(SongCredits::default());
        };
        let found = self
            .get_json(&format!(
                "/recording/?query={}&fmt=json&limit={SEARCH_LIMIT}",
                urlencoding::encode(&query)
            ))
            .await?;
        let Some(recording_id) = pick_recording(&found, title, artist, duration_ms) else {
            return Ok(SongCredits::default());
        };
        ensure_safe_token(&recording_id)?;

        let recording = self
            .get_json(&format!(
                "/recording/{}?inc=artist-credits+artist-rels+work-rels+recording-rels+work-level-rels&fmt=json",
                urlencoding::encode(&recording_id)
            ))
            .await?;
        let mut credits = parse_recording(&recording);
        credits.recording_id = Some(recording_id);

        if let Some(work_id) = first_work_id(&recording) {
            ensure_safe_token(&work_id)?;
            let own_artist = credited_artist(&recording);
            let mut versions = Vec::new();
            for page in 0..VERSION_PAGES {
                let body = self
                    .get_json(&format!(
                        "/recording?work={}&inc=artist-credits&fmt=json&limit=100&offset={}",
                        urlencoding::encode(&work_id),
                        page * 100
                    ))
                    .await?;
                versions.extend(body["recordings"].as_array().cloned().unwrap_or_default());
                let total = body["recording-count"].as_u64().unwrap_or(0) as usize;
                if (page + 1) * 100 >= total {
                    break;
                }
            }
            credits
                .connections
                .extend(other_versions(&versions, &own_artist));
        }
        Ok(credits)
    }
}

/// The Lucene query for one recording, or `None` when the tags are too empty to search.
fn recording_query(title: &str, artist: &str) -> Option<String> {
    let quote = |text: &str| text.replace(['"', '\\'], " ").trim().to_string();
    let title = quote(&strip_brackets(title));
    let artist = clean_artist_name(artist);
    let primary = cover_query::split_artists(&artist)
        .into_iter()
        .next()
        .map(|a| quote(&a))
        .unwrap_or_default();
    if title.is_empty() || primary.is_empty() || cover_query::is_neutral_artist(&primary) {
        return None;
    }
    Some(format!("recording:\"{title}\" AND artist:\"{primary}\""))
}

/// The title without trailing `(...)` / `[...]` notes, which MusicBrainz titles usually lack.
fn strip_brackets(title: &str) -> String {
    let cut = title.find(['(', '[']).unwrap_or(title.len());
    let head = title[..cut].trim();
    if head.is_empty() {
        title.trim().to_string()
    } else {
        head.to_string()
    }
}

/// The full artist credit of a recording or release (`A feat. B`).
pub(crate) fn credited_artist(entity: &Value) -> String {
    let mut joined = String::new();
    for entry in entity["artist-credit"].as_array().into_iter().flatten() {
        joined.push_str(entry["name"].as_str().unwrap_or_default());
        joined.push_str(entry["joinphrase"].as_str().unwrap_or_default());
    }
    joined.trim().to_string()
}

/// The search result that is the user's song: same title and artist, then preferably the same
/// length, then the one on the most releases (it is the one editors have filled in).
fn pick_recording(
    search: &Value,
    title: &str,
    artist: &str,
    duration_ms: Option<u64>,
) -> Option<String> {
    let wanted_title = title_key(title);
    let wanted_short = title_key(&strip_brackets(title));
    let wanted_artists = name_keys(artist);
    search["recordings"]
        .as_array()?
        .iter()
        .filter(|r| {
            let found = title_key(r["title"].as_str().unwrap_or_default());
            (found == wanted_title || found == wanted_short)
                && !name_keys(&credited_artist(r)).is_disjoint(&wanted_artists)
        })
        .max_by_key(|r| {
            let same_title = title_key(r["title"].as_str().unwrap_or_default()) == wanted_title;
            let same_length = match (duration_ms, r["length"].as_u64()) {
                (Some(wanted), Some(found)) => wanted.abs_diff(found) <= SAME_LENGTH_MS,
                _ => false,
            };
            let releases = r["releases"].as_array().map_or(0, Vec::len);
            let score = r["score"].as_u64().unwrap_or(0);
            (same_title, same_length, releases, score)
        })
        .and_then(|r| r["id"].as_str().map(str::to_string))
}

fn artist_role(relation_type: &str) -> Option<SongRole> {
    Some(match relation_type {
        "writer" => SongRole::Writer,
        "composer" => SongRole::Composer,
        "lyricist" | "librettist" => SongRole::Lyricist,
        "producer" => SongRole::Producer,
        "arranger" | "instrument arranger" | "vocal arranger" | "orchestrator" => {
            SongRole::Arranger
        }
        "remixer" => SongRole::Remixer,
        "instrument"
        | "vocal"
        | "performer"
        | "performing orchestra"
        | "conductor"
        | "programming" => SongRole::Performer,
        "mix" => SongRole::Mixer,
        "engineer" | "recording" | "sound" | "audio" | "mastering" => SongRole::Engineer,
        _ => return None,
    })
}

/// What a performer relation says they did.
fn performer_details(relation: &Value) -> Vec<String> {
    let kind = relation["type"].as_str().unwrap_or_default();
    let mut details: Vec<String> = relation["attributes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|a| !matches!(*a, "additional" | "assistant" | "co" | "guest" | "solo"))
        .map(str::to_string)
        .collect();
    if details.is_empty() {
        match kind {
            "vocal" => details.push("vocals".to_string()),
            "conductor" | "programming" | "performing orchestra" => details.push(kind.to_string()),
            _ => {}
        }
    }
    details
}

fn add_person(people: &mut Vec<SongPerson>, relation: &Value) {
    let Some(role) = relation["type"].as_str().and_then(artist_role) else {
        return;
    };
    let Some(name) = relation["artist"]["name"].as_str() else {
        return;
    };
    let details = if role == SongRole::Performer {
        performer_details(relation)
    } else {
        Vec::new()
    };
    match people.iter_mut().find(|p| p.name == name && p.role == role) {
        Some(person) => {
            for detail in details {
                if !person.details.contains(&detail) {
                    person.details.push(detail);
                }
            }
        }
        None => people.push(SongPerson {
            name: name.to_string(),
            role,
            details,
        }),
    }
}

fn recording_connection(relation: &Value) -> Option<SongConnection> {
    let forward = relation["direction"].as_str() == Some("forward");
    let kind = match relation["type"].as_str()? {
        "samples material" if forward => ConnectionKind::Samples,
        "samples material" => ConnectionKind::SampledBy,
        "remix" if forward => ConnectionKind::RemixOf,
        "remix" => ConnectionKind::RemixedBy,
        _ => return None,
    };
    let other = &relation["recording"];
    Some(SongConnection {
        kind,
        title: other["title"].as_str()?.to_string(),
        artist: credited_artist(other),
    })
}

/// Credits and sample/remix connections of a recording lookup. Writers hang off the linked work.
pub fn parse_recording(recording: &Value) -> SongCredits {
    let mut credits = SongCredits::default();
    for relation in recording["relations"].as_array().into_iter().flatten() {
        match relation["target-type"].as_str() {
            Some("artist") => add_person(&mut credits.people, relation),
            Some("recording") => {
                if let Some(connection) = recording_connection(relation)
                    && !credits.connections.contains(&connection)
                {
                    credits.connections.push(connection);
                }
            }
            Some("work") if relation["type"].as_str() == Some("performance") => {
                credits.is_cover |= relation["attributes"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|v| v.as_str() == Some("cover")));
                for nested in relation["work"]["relations"]
                    .as_array()
                    .into_iter()
                    .flatten()
                {
                    if nested["target-type"].as_str() == Some("artist") {
                        add_person(&mut credits.people, nested);
                    }
                }
            }
            _ => {}
        }
    }
    credits.people.sort_by_key(|p| p.role);
    credits
}

fn first_work_id(recording: &Value) -> Option<String> {
    recording["relations"]
        .as_array()?
        .iter()
        .filter(|r| r["type"].as_str() == Some("performance"))
        .find_map(|r| r["work"]["id"].as_str().map(str::to_string))
}

/// One entry per other artist who recorded the composition.
fn other_versions(recordings: &[Value], own_artist: &str) -> Vec<SongConnection> {
    let own = name_keys(own_artist);
    let mut seen = HashSet::new();
    recordings
        .iter()
        .filter_map(|r| {
            let title = r["title"].as_str()?;
            let artist = credited_artist(r);
            if artist.is_empty() || !name_keys(&artist).is_disjoint(&own) {
                return None;
            }
            seen.insert(artist.to_lowercase()).then(|| SongConnection {
                kind: ConnectionKind::OtherVersion,
                title: title.to_string(),
                artist,
            })
        })
        .take(MAX_VERSIONS)
        .collect()
}
