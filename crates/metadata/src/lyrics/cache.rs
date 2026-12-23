//! In-memory cache of LRCLIB answers, including "this song has no lyrics".

use super::LyricsDto;
use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

pub(super) const LYRICS_CACHE_CAPACITY: usize = 256;
pub(super) const LYRICS_NEGATIVE_TTL: Duration = Duration::from_secs(3600);

#[derive(Debug, Clone, Hash, PartialEq, Eq)]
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

#[derive(Debug, Clone)]
pub(super) enum CachedLyrics {
    Hit(LyricsDto),
    NegativeMiss { cached_at: Instant },
}

#[derive(Default)]
pub(super) struct LyricsLruCache {
    pub(super) entries: HashMap<LyricsCacheKey, CachedLyrics>,
    order: VecDeque<LyricsCacheKey>,
}

impl LyricsLruCache {
    fn touch(&mut self, key: &LyricsCacheKey) {
        if let Some(pos) = self.order.iter().position(|k| k == key) {
            self.order.remove(pos);
        }
        self.order.push_back(key.clone());
    }

    pub(super) fn get(&mut self, key: &LyricsCacheKey, now: Instant) -> Option<Option<LyricsDto>> {
        enum Lookup {
            Hit(LyricsDto),
            MissValid,
            Expired,
            Absent,
        }

        let state = match self.entries.get(key) {
            Some(CachedLyrics::Hit(dto)) => Lookup::Hit(dto.clone()),
            Some(CachedLyrics::NegativeMiss { cached_at }) => {
                if now.saturating_duration_since(*cached_at) < LYRICS_NEGATIVE_TTL {
                    Lookup::MissValid
                } else {
                    Lookup::Expired
                }
            }
            None => Lookup::Absent,
        };

        match state {
            Lookup::Hit(dto) => {
                self.touch(key);
                Some(Some(dto))
            }
            Lookup::MissValid => {
                self.touch(key);
                Some(None)
            }
            Lookup::Expired => {
                self.entries.remove(key);
                if let Some(pos) = self.order.iter().position(|k| k == key) {
                    self.order.remove(pos);
                }
                None
            }
            Lookup::Absent => None,
        }
    }

    pub(super) fn insert(&mut self, key: LyricsCacheKey, val: CachedLyrics) {
        if self.entries.contains_key(&key) {
            self.entries.insert(key.clone(), val);
            self.touch(&key);
            return;
        }
        while self.entries.len() >= LYRICS_CACHE_CAPACITY {
            if let Some(oldest) = self.order.pop_front() {
                self.entries.remove(&oldest);
            } else {
                break;
            }
        }
        self.order.push_back(key.clone());
        self.entries.insert(key, val);
    }
}

pub(super) fn lyrics_cache() -> &'static Mutex<LyricsLruCache> {
    static CACHE: OnceLock<Mutex<LyricsLruCache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(LyricsLruCache::default()))
}
