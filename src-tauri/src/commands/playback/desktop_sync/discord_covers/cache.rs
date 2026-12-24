//! Covers and recent misses kept in memory.

use super::*;

pub(super) fn album_cache_key(album_id: Option<i64>) -> Option<String> {
    album_id
        .filter(|&id| id > 0)
        .map(|id| format!("album:{id}"))
}

pub(super) const DISCORD_COVER_CACHE_CAP: usize = 512;
/// How long a failed cover lookup is not repeated (the same album on every track change).
const COVER_MISS_TTL: Duration = Duration::from_secs(600);

struct CachedCover {
    url: String,
    album_id: Option<i64>,
}

/// Bounded cover-URL + temporary miss cache shared across `AppState`.
#[derive(Default)]
pub struct DiscordCoverCache {
    entries: HashMap<String, CachedCover>,
    order: VecDeque<String>,
    pub(super) misses: HashMap<String, (Instant, Option<i64>)>,
}

impl DiscordCoverCache {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.entries.get(key).map(|cover| cover.url.as_str())
    }

    pub fn insert(&mut self, key: String, url: String) {
        self.store(
            key,
            CachedCover {
                url,
                album_id: None,
            },
        );
    }

    fn store(&mut self, key: String, cover: CachedCover) {
        if !self.entries.contains_key(&key) {
            while self.entries.len() >= DISCORD_COVER_CACHE_CAP {
                let Some(evicted) = self.order.pop_front() else {
                    break;
                };
                self.entries.remove(&evicted);
            }
            self.order.push_back(key.clone());
        }
        self.misses.remove(&key);
        self.entries.insert(key, cover);
    }

    /// Caches under `cache_key` only, remembering which album the cover was found for.
    pub fn insert_for_album(&mut self, cache_key: &str, album_id: Option<i64>, url: &str) {
        if cache_key.is_empty() {
            return;
        }
        let cover = CachedCover {
            url: url.to_string(),
            album_id: album_id.filter(|&id| id > 0),
        };
        self.store(cache_key.to_string(), cover);
    }

    pub fn insert_album_and_key(&mut self, album_id: Option<i64>, cache_key: &str, url: &str) {
        if let Some(album_key) = album_cache_key(album_id) {
            self.insert_for_album(&album_key, album_id, url);
        }
        self.insert_for_album(cache_key, album_id, url);
    }

    /// Forgets `cache_key` and everything cached for the album, under whichever artist.
    pub fn remove_album_and_key(&mut self, album_id: Option<i64>, cache_key: &str) {
        let album_id = album_id.filter(|&id| id > 0);
        let album_key = album_cache_key(album_id);
        let of_album = |id: Option<i64>| album_id.is_some() && id == album_id;
        self.entries.retain(|key, cover| {
            key != cache_key && album_key.as_ref() != Some(key) && !of_album(cover.album_id)
        });
        self.order.retain(|key| self.entries.contains_key(key));
        self.misses
            .retain(|key, (_, id)| key != cache_key && !of_album(*id));
    }

    pub fn key_belongs_to_album(&self, cache_key: &str, album_id: i64) -> bool {
        let found = self.entries.get(cache_key).and_then(|cover| cover.album_id);
        let missed = self.misses.get(cache_key).and_then(|(_, id)| *id);
        found == Some(album_id) || missed == Some(album_id)
    }

    pub fn recently_missed(&mut self, cache_key: &str) -> bool {
        match self.misses.get(cache_key) {
            Some((at, _)) if at.elapsed() < COVER_MISS_TTL => true,
            Some(_) => {
                self.misses.remove(cache_key);
                false
            }
            None => false,
        }
    }

    pub fn remember_miss(&mut self, cache_key: String, album_id: Option<i64>) {
        if self.misses.len() >= DISCORD_COVER_CACHE_CAP && !self.misses.contains_key(&cache_key) {
            // Room for one more: the expired misses go first, then the oldest one.
            self.misses
                .retain(|_, (at, _)| at.elapsed() < COVER_MISS_TTL);
            if self.misses.len() >= DISCORD_COVER_CACHE_CAP {
                let oldest = self
                    .misses
                    .iter()
                    .min_by_key(|(_, (at, _))| *at)
                    .map(|(key, _)| key.clone());
                if let Some(oldest) = oldest {
                    self.misses.remove(&oldest);
                }
            }
        }
        self.misses.insert(cache_key, (Instant::now(), album_id));
    }
}
