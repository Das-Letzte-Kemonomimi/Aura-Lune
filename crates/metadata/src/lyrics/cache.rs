//! In-memory cache of LRCLIB answers, including "this song has no lyrics".

use super::LyricsDto;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub(super) const LYRICS_CACHE_CAPACITY: usize = 256;
pub(super) const LYRICS_NEGATIVE_TTL: Duration = Duration::from_secs(3600);

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct LyricsCacheKey {
    artist: String,
    title: String,
    album: Option<String>,
    duration_sec: Option<u64>,
}

impl LyricsCacheKey {
    pub(super) fn new(
        artist: &str,
        title: &str,
        album: Option<&str>,
        duration_sec: Option<f64>,
    ) -> Self {
        Self {
            artist: artist.trim().to_ascii_lowercase(),
            title: title.trim().to_ascii_lowercase(),
            album: album
                .map(|a| a.trim().to_ascii_lowercase())
                .filter(|a| !a.is_empty()),
            duration_sec: duration_sec
                .filter(|d| *d > 0.0 && d.is_finite())
                .map(|d| d.round() as u64),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(super) struct CachedLyrics {
    /// `None` when LRCLIB has no lyrics for the song, which counts for [`LYRICS_NEGATIVE_TTL`].
    pub(super) lyrics: Option<LyricsDto>,
    pub(super) cached_at: Instant,
}

#[derive(Default)]
pub(super) struct LyricsLruCache {
    /// The most recently used last.
    pub(super) entries: Vec<(LyricsCacheKey, CachedLyrics)>,
}

impl LyricsLruCache {
    pub(super) fn get(&mut self, key: &LyricsCacheKey, now: Instant) -> Option<CachedLyrics> {
        let index = self.entries.iter().position(|(k, _)| k == key)?;
        let (key, found) = self.entries.remove(index);
        let age = now.saturating_duration_since(found.cached_at);
        if found.lyrics.is_none() && age >= LYRICS_NEGATIVE_TTL {
            return None;
        }
        self.entries.push((key, found.clone()));
        Some(found)
    }

    pub(super) fn insert(&mut self, key: LyricsCacheKey, lyrics: CachedLyrics) {
        self.entries.retain(|(k, _)| *k != key);
        if self.entries.len() >= LYRICS_CACHE_CAPACITY {
            self.entries.remove(0);
        }
        self.entries.push((key, lyrics));
    }
}

pub(super) static LYRICS_CACHE: Mutex<LyricsLruCache> = Mutex::new(LyricsLruCache {
    entries: Vec::new(),
});
