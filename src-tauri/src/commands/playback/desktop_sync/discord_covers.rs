//! Public cover addresses for Discord, looked up once per album.

use super::*;

fn album_cache_key(album_id: Option<i64>) -> Option<String> {
    album_id
        .filter(|&id| id > 0)
        .map(|id| format!("album:{id}"))
}

const DISCORD_COVER_CACHE_CAP: usize = 512;

/// How long a failed cover lookup is not repeated (the same album on every track change).
const COVER_MISS_TTL: std::time::Duration = std::time::Duration::from_secs(600);

/// Bounded cover-URL + temporary miss cache shared across `AppState`.
#[derive(Default)]
pub struct DiscordCoverCache {
    entries: std::collections::HashMap<String, String>,
    order: std::collections::VecDeque<String>,
    misses: std::collections::HashMap<String, std::time::Instant>,
}

impl DiscordCoverCache {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.entries.get(key).map(String::as_str)
    }

    pub fn insert(&mut self, key: String, url: String) {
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
        self.entries.insert(key, url);
    }

    pub fn insert_album_and_key(&mut self, album_id: Option<i64>, cache_key: &str, url: &str) {
        if let Some(akey) = album_cache_key(album_id) {
            self.insert(akey, url.to_string());
        }
        if !cache_key.is_empty() {
            self.insert(cache_key.to_string(), url.to_string());
        }
    }

    pub fn remove_album_and_key(&mut self, album_id: Option<i64>, cache_key: &str) {
        if let Some(akey) = album_cache_key(album_id) {
            self.entries.remove(&akey);
        }
        self.entries.remove(cache_key);
    }

    pub fn recently_missed(&mut self, cache_key: &str) -> bool {
        match self.misses.get(cache_key) {
            Some(at) if at.elapsed() < COVER_MISS_TTL => true,
            Some(_) => {
                self.misses.remove(cache_key);
                false
            }
            None => false,
        }
    }

    pub fn remember_miss(&mut self, cache_key: String) {
        self.misses.insert(cache_key, std::time::Instant::now());
    }
}

pub(super) fn lookup_discord_cached_art(
    state: &AppState,
    keys: &ParsedMetadataKeys,
    album_id: Option<i64>,
    cache_key: &str,
) -> Option<String> {
    let cache = state.integrations.discord_covers.read_safe();
    if let Some(akey) = album_cache_key(album_id) {
        if let Some(hit) = cache.get(&akey) {
            return Some(hit.to_string());
        }
        // When album_id is known, never fall back to a generic title-only cache entry across
        // unrelated homonymous albums if the album itself had not been cached under album_id.
        return cache.get(cache_key).map(str::to_string);
    }
    cache
        .get(cache_key)
        .or_else(|| {
            let title_key = format!(
                "{}---{}",
                keys.effective_artist.trim().to_lowercase(),
                keys.effective_title.trim().to_lowercase()
            );
            cache.get(&title_key)
        })
        .map(str::to_string)
}

/// What to search for, taken from the library when the track is in it: the album title and
/// album artist from the database are cleaner than the queue item's track artist, and a
/// MusicBrainz release id from the file tags identifies the cover exactly.
struct CoverLookup {
    pub(super) album_id: Option<i64>,
    pub(super) album: String,
    pub(super) artist: String,
    release_mbid: Option<String>,
    pub(super) remote_cover_url: Option<String>,
    context: metadata::AlbumLookupContext,
}

async fn resolve_cover_lookup(
    db: &storage::Database,
    track: &desktop_integration::DiscordTrackInfo,
    search_album: bool,
    track_id: Option<i64>,
) -> CoverLookup {
    let mut lookup = CoverLookup {
        album_id: None,
        album: if search_album {
            track.album.clone()
        } else {
            String::new()
        },
        artist: track.artist.clone(),
        release_mbid: None,
        remote_cover_url: None,
        context: metadata::AlbumLookupContext::default(),
    };
    let Some(track_id) = track_id else {
        return lookup;
    };
    let album_id = match db.get_track_by_id(track_id).await {
        Ok(Some(record)) => record.album_id,
        _ => None,
    };
    let Some(album_id) = album_id else {
        return lookup;
    };
    let Ok(Some(ctx)) = db.get_album_cover_context(album_id).await else {
        return lookup;
    };
    lookup.context = super::super::super::metadata::album_lookup_context_from_storage(&ctx);
    lookup.release_mbid = ctx.release_mbid;
    let album = ctx.album;
    lookup.album_id = Some(album.id);
    lookup.remote_cover_url = album
        .remote_cover_url
        .filter(|u| u.starts_with("http://") || u.starts_with("https://"));
    if !metadata::cover_query::is_unknown_album(&album.title) {
        lookup.album = album.title;
    }
    if !metadata::cover_query::is_neutral_artist(&album.album_artist) {
        lookup.artist = album.album_artist;
    }
    lookup
}

/// Searches for a cover online in the background and updates Rich Presence.
///
/// Order: album-id cache / persisted remote_cover_url / stored release MBID -> context-aware best match -> exact song lookup.
pub(crate) fn spawn_discord_cover_search(
    state: &AppState,
    discord: &std::sync::Arc<desktop_integration::DiscordRpcController>,
    track: desktop_integration::DiscordTrackInfo,
    search_album: bool,
    cache_key: String,
    track_id: Option<i64>,
) {
    let missed = state
        .integrations
        .discord_covers
        .write_safe()
        .recently_missed(&cache_key);
    if !discord.get_status().enabled || missed {
        return;
    }
    let discord = discord.clone();
    let cover_archive = state.cover_archive.clone();
    let mb = state.mb.clone();
    let db = state.db.clone();
    let cache = state.integrations.discord_covers.clone();
    state.rt.spawn(async move {
        let lookup = resolve_cover_lookup(&db, &track, search_album, track_id).await;
        if let Some(akey) = album_cache_key(lookup.album_id) {
            {
                let c = cache.read_safe();
                if let Some(cached) = c.get(&akey) {
                    discord.update_track(desktop_integration::DiscordTrackInfo {
                        art_url: Some(cached.to_string()),
                        ..track
                    });
                    return;
                }
            }
        }

        if let Some(persisted) = lookup.remote_cover_url.clone() {
            cache
                .write_safe()
                .insert_album_and_key(lookup.album_id, &cache_key, &persisted);
            discord.update_track(desktop_integration::DiscordTrackInfo {
                art_url: Some(persisted),
                ..track
            });
            return;
        }

        let mut found = match &lookup.release_mbid {
            Some(mbid) => cover_archive.release_front_url(mbid).await,
            None => None,
        };
        let cover_url = |c: metadata::CoverCandidateDto| {
            if c.thumbnail_url.is_empty() {
                c.full_url
            } else {
                c.thumbnail_url
            }
        };
        if found.is_none() {
            found = cover_archive
                .find_best_cover_for_album(
                    &lookup.album,
                    &lookup.artist,
                    Some(&track.title),
                    &lookup.context,
                    Some(&mb),
                )
                .await
                .map(cover_url);
        }

        // No exact cover: fall back to the closest release (e.g. the parent soundtrack of an
        // edition album). It is cached in memory only, so a later exact match can replace it.
        let mut approximate = false;
        if found.is_none()
            && let Some(closest) = cover_archive
                .find_closest_cover_for_album(
                    &lookup.album,
                    &lookup.artist,
                    &lookup.context,
                    Some(&mb),
                )
                .await
        {
            info!(
                "Discord cover for '{}': approximate match '{}'",
                lookup.album, closest.title
            );
            approximate = true;
            found = Some(cover_url(closest));
        }

        let best_url = found.filter(|u| u.starts_with("http://") || u.starts_with("https://"));
        let Some(best_url) = best_url else {
            info!("Discord cover for '{}': none found", lookup.album);
            cache.write_safe().remember_miss(cache_key);
            return;
        };
        if !approximate {
            info!("Discord cover for '{}': exact match", lookup.album);
            if let Some(aid) = lookup.album_id {
                let _ = db.set_album_remote_cover_url(aid, Some(&best_url)).await;
            }
        }
        cache
            .write_safe()
            .insert_album_and_key(lookup.album_id, &cache_key, &best_url);
        discord.update_track(desktop_integration::DiscordTrackInfo {
            art_url: Some(best_url),
            ..track
        });
    });
}
