//! Song lyrics, from the first source that has them:
//!
//! 1. a local .lrc file next to the track,
//! 2. lyrics stored in the audio file's own tags,
//! 3. the open LRCLIB API.
//!
//! LRC text ([mm:ss.xx] timestamps) from any source becomes synced lines. Word tags
//! (`<mm:ss.xx>`, "enhanced" LRC) and LRCLIB's Lyricsfile additionally time each word, for karaoke.

mod cache;
mod local;
mod lrc;
mod lrclib;
mod lyricsfile;
mod matching;
mod words;

pub use local::{find_embedded_lyrics, find_local_lrc, find_local_lyrics};
pub use lrc::parse_lrc_content;
pub use lrclib::{LrclibAnswer, LrclibClient};

use cache::{CachedLyrics, LyricsCacheKey, lyrics_cache};
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;
use std::time::Instant;
use tracing::debug;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct LyricLineDto {
    pub time_ms: u64,
    /// When the singing stops, only if the source says so and it is before the next line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_ms: Option<u64>,
    pub text: String,
    /// A second text sung at the same time, usually a translation. May span several lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub translation: Option<String>,
    /// Timed words of the line; empty when the source only times whole lines.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub words: Vec<LyricWordDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LyricWordDto {
    pub time_ms: u64,
    /// When the word ends, if the source says; otherwise it lasts until the next one.
    pub end_ms: Option<u64>,
    /// Includes the space that separates it from the next word.
    pub text: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct LyricsDto {
    pub is_synced: bool,
    pub lines: Vec<LyricLineDto>,
    pub plain_lyrics: Option<String>,
    pub source: String, // "local_lrc" | "embedded" | "lrclib"
    /// Language code of the lyrics (`ja`, `en`, …), if the source says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
}

/// Fetches song lyrics: local ones first (see [`find_local_lyrics`]), then the LRCLIB API.
pub async fn fetch_lyrics_online_or_local(
    track_path: Option<&str>,
    title: &str,
    artist: &str,
    album: Option<&str>,
    duration_sec: Option<f64>,
) -> Option<LyricsDto> {
    if let Some(path) = track_path {
        let clean_path = local::local_path_from_uri(path);
        let found = tokio::task::spawn_blocking(move || find_local_lyrics(&clean_path)).await;
        if let Ok(Some(lyrics)) = found {
            return Some(lyrics);
        }
    }

    let cache_key = LyricsCacheKey::new(artist, title, album, duration_sec);
    if let Ok(mut guard) = lyrics_cache().lock()
        && let Some(cached) = guard.get(&cache_key, Instant::now())
    {
        return cached;
    }

    // One client for the whole process (connection pool) instead of a new one per track.
    static LRCLIB: LazyLock<LrclibClient> = LazyLock::new(LrclibClient::default);
    let answer = match LRCLIB.find(title, artist, album, duration_sec).await {
        Ok(answer) => answer,
        Err(e) => {
            debug!("LRCLIB lookup failed: {e}");
            return None;
        }
    };

    // An incomplete answer (the search failed) is asked for again next time.
    if answer.complete
        && let Ok(mut guard) = lyrics_cache().lock()
    {
        let entry = match &answer.lyrics {
            Some(dto) => CachedLyrics::Hit(dto.clone()),
            None => CachedLyrics::NegativeMiss {
                cached_at: Instant::now(),
            },
        };
        guard.insert(cache_key, entry);
    }
    answer.lyrics
}

#[cfg(test)]
#[path = "lyrics_test.rs"]
mod tests;
