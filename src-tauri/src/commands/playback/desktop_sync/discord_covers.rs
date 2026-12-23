//! Public cover addresses for Discord, looked up once per album.

use super::*;
use crate::single_flight::SingleFlightLocks;
use desktop_integration::{DiscordRpcController, DiscordTrackInfo};
use std::collections::{HashMap, VecDeque};
use std::sync::{LazyLock, RwLock};
use std::time::{Duration, Instant};
use tracing::warn;

fn album_cache_key(album_id: Option<i64>) -> Option<String> {
    album_id
        .filter(|&id| id > 0)
        .map(|id| format!("album:{id}"))
}

const DISCORD_COVER_CACHE_CAP: usize = 512;

/// How long a failed cover lookup is not repeated (the same album on every track change).
const COVER_MISS_TTL: Duration = Duration::from_secs(600);

/// How long a cover that is not saved with its album is remembered across restarts.
const SAVED_COVER_TTL_SECS: i64 = 7 * 24 * 60 * 60;

/// How long "nothing found" is remembered across restarts.
const SAVED_MISS_TTL_SECS: i64 = 24 * 60 * 60;

/// One lookup per key at a time: the others wait and read what it cached.
static LOOKUP_LOCKS: LazyLock<SingleFlightLocks<String>> =
    LazyLock::new(SingleFlightLocks::default);

struct CachedCover {
    url: String,
    album_id: Option<i64>,
}

/// Bounded cover-URL + temporary miss cache shared across `AppState`.
#[derive(Default)]
pub struct DiscordCoverCache {
    entries: HashMap<String, CachedCover>,
    order: VecDeque<String>,
    misses: HashMap<String, (Instant, Option<i64>)>,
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

/// Where a lookup reads from and what it fills.
struct CoverSources<'a> {
    db: &'a storage::Database,
    stores: &'a metadata::CoverArtArchiveClient,
    mb: Option<&'a metadata::MusicBrainzClient>,
    cache: &'a RwLock<DiscordCoverCache>,
}

/// The song a cover is wanted for.
struct CoverSearch {
    title: String,
    artist: String,
    /// Empty when the queue item names no real album.
    album: String,
    cache_key: String,
    track_id: Option<i64>,
}

impl CoverSearch {
    fn song_key(&self) -> String {
        song_cache_key(&self.cache_key, &self.title)
    }
}

/// What to search for, taken from the library when the track is in it: the album title and
/// album artist from the database are cleaner than the queue item's track artist, and a
/// MusicBrainz release id from the file tags identifies the cover exactly.
struct CoverLookup {
    album_id: Option<i64>,
    album: String,
    artist: String,
    release_mbid: Option<String>,
    remote_cover_url: Option<String>,
    context: metadata::AlbumLookupContext,
}

async fn resolve_cover_lookup(db: &storage::Database, search: &CoverSearch) -> CoverLookup {
    let mut lookup = CoverLookup {
        album_id: None,
        album: search.album.clone(),
        artist: search.artist.clone(),
        release_mbid: None,
        remote_cover_url: None,
        context: metadata::AlbumLookupContext::default(),
    };
    let Some(track_id) = search.track_id else {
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
    lookup.remote_cover_url = album.remote_cover_url.filter(|u| is_web_url(u));
    if !metadata::cover_query::is_unknown_album(&album.title) {
        lookup.album = album.title;
    }
    if !metadata::cover_query::is_neutral_artist(&album.album_artist) {
        lookup.artist = album.album_artist;
    }
    lookup
}

fn is_web_url(url: &str) -> bool {
    url.starts_with("http://") || url.starts_with("https://")
}

/// A cover found online, by how it was matched.
enum Found {
    Album(String),
    Song(String),
    Approximate(String),
}

fn public_url(candidate: metadata::CoverCandidateDto) -> Option<String> {
    let url = if candidate.thumbnail_url.is_empty() {
        candidate.full_url
    } else {
        candidate.thumbnail_url
    };
    is_web_url(&url).then_some(url)
}

/// Order: stored release MBID, the album under its album artist, the song under its track
/// artist, then the closest release (e.g. the parent soundtrack of an edition album).
async fn search_stores(
    sources: &CoverSources<'_>,
    lookup: &CoverLookup,
    search: &CoverSearch,
) -> Option<Found> {
    if let Some(mbid) = &lookup.release_mbid
        && let Some(url) = sources.stores.release_front_url(mbid).await
    {
        return Some(Found::Album(url));
    }
    let album = sources
        .stores
        .find_best_cover_for_album(
            &lookup.album,
            &lookup.artist,
            None,
            &lookup.context,
            sources.mb,
        )
        .await;
    if let Some(url) = album.and_then(public_url) {
        return Some(Found::Album(url));
    }
    let song = sources
        .stores
        .find_song_cover(&search.artist, &search.title)
        .await;
    if let Some(url) = song.and_then(public_url) {
        return Some(Found::Song(url));
    }
    let closest = sources
        .stores
        .find_closest_cover_for_album(&lookup.album, &lookup.artist, &lookup.context, sources.mb)
        .await?;
    info!(
        "Discord cover for '{}': approximate match '{}'",
        lookup.album, closest.title
    );
    public_url(closest).map(Found::Approximate)
}

/// Whether the album is named after the song, so that the song's cover is the album's.
fn album_names_song(album: &str, title: &str) -> bool {
    let words = |text: &str| format!(" {} ", metadata::cover_query::normalize(text));
    let title = words(title);
    !title.trim().is_empty() && words(album).contains(&title)
}

async fn save_lookup(
    db: &storage::Database,
    cache_key: &str,
    album_id: Option<i64>,
    url: Option<&str>,
    ttl_secs: i64,
) {
    if let Err(e) = db
        .save_discord_cover_lookup(cache_key, album_id, url, ttl_secs)
        .await
    {
        warn!("Failed to save the Discord cover lookup: {e}");
    }
}

/// The cover saved with the album by now, also put in the memory cache. A search takes seconds,
/// and a cover may have been picked for the album meanwhile: it wins over what the search found.
async fn cache_saved_album_cover(
    sources: &CoverSources<'_>,
    album_id: Option<i64>,
    cache_key: &str,
) -> Option<String> {
    let album = match sources.db.get_album_by_id(album_id?).await {
        Ok(album) => album?,
        Err(e) => {
            warn!("Failed to read the album's cover after the Discord search: {e}");
            return None;
        }
    };
    let url = album.remote_cover_url.filter(|u| is_web_url(u))?;
    sources
        .cache
        .write_safe()
        .insert_album_and_key(album_id, cache_key, &url);
    Some(url)
}

/// Order: memory cache, the album's saved `remote_cover_url`, a saved lookup that has not
/// expired, then the stores. A cover of the whole album is kept under the album's key; "nothing
/// found" and the cover of one song only under the song's key.
async fn find_discord_cover(sources: CoverSources<'_>, search: &CoverSearch) -> Option<String> {
    let flight = LOOKUP_LOCKS.get(search.cache_key.as_str());
    let _turn = flight.lock().await;

    let key = search.cache_key.as_str();
    let song_key = search.song_key();
    if sources.cache.write_safe().recently_missed(&song_key) {
        return None;
    }
    let lookup = resolve_cover_lookup(sources.db, search).await;
    let album_id = lookup.album_id;
    let cached = {
        let cache = sources.cache.read_safe();
        album_cache_key(album_id)
            .and_then(|album_key| cache.get(&album_key).map(str::to_string))
            .or_else(|| cache.get(key).map(str::to_string))
            .or_else(|| cache.get(&song_key).map(str::to_string))
    };
    if cached.is_some() {
        return cached;
    }
    if let Some(url) = &lookup.remote_cover_url {
        sources
            .cache
            .write_safe()
            .insert_album_and_key(album_id, key, url);
        return Some(url.clone());
    }
    for saved_key in [key, song_key.as_str()] {
        match sources.db.discord_cover_lookup(saved_key).await {
            Ok(Some(Some(url))) => {
                sources
                    .cache
                    .write_safe()
                    .insert_for_album(saved_key, album_id, &url);
                return Some(url);
            }
            Ok(Some(None)) => {
                sources
                    .cache
                    .write_safe()
                    .remember_miss(saved_key.to_string(), album_id);
                return None;
            }
            Ok(None) => {}
            Err(e) => warn!("Failed to read the saved Discord cover lookup: {e}"),
        }
    }

    // Counts only this search: another one's answers must not hide that this one was offline.
    let stores = sources.stores.counting_own_answers();
    let own = CoverSources {
        stores: &stores,
        ..sources
    };
    let found = search_stores(&own, &lookup, search).await;
    if let Some(url) = cache_saved_album_cover(&sources, album_id, key).await {
        return Some(url);
    }
    let Some(found) = found else {
        info!("Discord cover for '{}': none found", lookup.album);
        sources
            .cache
            .write_safe()
            .remember_miss(song_key.clone(), album_id);
        // Offline is not "no cover": only a store that answered can say so.
        if stores.answered_requests() > 0 {
            save_lookup(sources.db, &song_key, album_id, None, SAVED_MISS_TTL_SECS).await;
        }
        return None;
    };

    match found {
        Found::Song(url) if !album_names_song(&lookup.album, &search.title) => {
            sources
                .cache
                .write_safe()
                .insert_for_album(&song_key, album_id, &url);
            save_lookup(
                sources.db,
                &song_key,
                album_id,
                Some(&url),
                SAVED_COVER_TTL_SECS,
            )
            .await;
            Some(url)
        }
        Found::Approximate(url) => {
            // Not saved with the album, so a later exact match can replace it.
            sources
                .cache
                .write_safe()
                .insert_album_and_key(album_id, key, &url);
            save_lookup(sources.db, key, album_id, Some(&url), SAVED_COVER_TTL_SECS).await;
            Some(url)
        }
        Found::Album(url) | Found::Song(url) => {
            info!("Discord cover for '{}': exact match", lookup.album);
            match album_id {
                Some(id) => match sources.db.fill_album_remote_cover_url(id, &url).await {
                    Ok(true) => {}
                    Ok(false) => {
                        if let Some(saved) = cache_saved_album_cover(&sources, album_id, key).await
                        {
                            return Some(saved);
                        }
                    }
                    Err(e) => warn!("Failed to save the Discord cover of album #{id}: {e}"),
                },
                None => {
                    save_lookup(sources.db, key, None, Some(&url), SAVED_COVER_TTL_SECS).await;
                }
            }
            sources
                .cache
                .write_safe()
                .insert_album_and_key(album_id, key, &url);
            Some(url)
        }
    }
}

/// Sends a track that has no cover yet and looks one up in the background.
pub(super) fn show_with_cover_search(
    state: &AppState,
    discord: &Arc<DiscordRpcController>,
    shown: DiscordTrackInfo,
    keys: ParsedMetadataKeys,
    track_id: Option<i64>,
) {
    let nothing_to_search = keys.effective_artist.trim().is_empty()
        && keys.effective_title.trim().is_empty()
        && shown.album.trim().is_empty();
    let missed = state
        .integrations
        .discord_covers
        .write_safe()
        .recently_missed(&keys.song_key());
    if nothing_to_search || missed || !discord.get_status().enabled {
        discord.update_track(shown);
        return;
    }
    discord.update_track_awaiting_cover(shown.clone());

    let search = CoverSearch {
        title: keys.effective_title,
        artist: keys.effective_artist,
        album: if keys.is_generic_album {
            String::new()
        } else {
            shown.album.clone()
        },
        cache_key: keys.cache_key,
        track_id,
    };
    let discord = discord.clone();
    let state_bg = state.clone();
    state.rt.spawn(async move {
        let sources = CoverSources {
            db: &state_bg.db,
            stores: &state_bg.cover_archive,
            mb: Some(&state_bg.mb),
            cache: &state_bg.integrations.discord_covers,
        };
        let art_url = find_discord_cover(sources, &search).await;
        discord.resolve_cover(shown, art_url);
    });
}

#[cfg(test)]
#[path = "discord_covers_test.rs"]
mod tests;
