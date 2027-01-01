//! Finding the cover of a song: saved ones first, then the stores.

use super::*;
use crate::commands::paths::is_web_url;
use std::ops::ControlFlow;

/// How long a cover that is not saved with its album is remembered across restarts.
const SAVED_COVER_TTL_SECS: i64 = 7 * 24 * 60 * 60;
/// How long "nothing found" is remembered across restarts.
const SAVED_MISS_TTL_SECS: i64 = 24 * 60 * 60;

/// One lookup per key at a time: the others wait and read what it cached.
static LOOKUP_LOCKS: LazyLock<SingleFlightLocks<String>> =
    LazyLock::new(SingleFlightLocks::default);

/// Where a lookup reads from and what it fills.
pub(super) struct CoverSources<'a> {
    pub(super) db: &'a storage::Database,
    pub(super) stores: &'a metadata::CoverArtArchiveClient,
    pub(super) mb: Option<&'a metadata::MusicBrainzClient>,
    pub(super) cache: &'a RwLock<DiscordCoverCache>,
}

/// The song a cover is wanted for.
pub(super) struct CoverSearch {
    pub(super) title: String,
    pub(super) artist: String,
    /// Empty when the queue item names no real album.
    pub(super) album: String,
    pub(super) cache_key: String,
    pub(super) track_id: Option<i64>,
    pub(super) duration_ms: u64,
    /// Whether the song was uploaded to YouTube, where titles hold more than the song's name.
    pub(super) is_youtube: bool,
}

impl CoverSearch {
    pub(super) fn song_key(&self) -> String {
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
    library_lookup(db, search)
        .await
        .unwrap_or_else(|| CoverLookup {
            album_id: None,
            album: search.album.clone(),
            artist: search.artist.clone(),
            release_mbid: None,
            remote_cover_url: None,
            context: metadata::AlbumLookupContext::default(),
        })
}

async fn library_lookup(db: &storage::Database, search: &CoverSearch) -> Option<CoverLookup> {
    let track = db.get_track_by_id(search.track_id?).await.ok()??;
    let ctx = db.get_album_cover_context(track.album_id?).await.ok()??;
    // All songs without an album share this row. Nothing about it is true for one of them.
    if metadata::cover_query::is_unknown_album(&ctx.album.title) {
        return None;
    }
    let context = crate::commands::metadata::album_lookup_context_from_storage(&ctx);
    let album = ctx.album;
    Some(CoverLookup {
        album_id: Some(album.id),
        album: album.title,
        artist: if metadata::cover_query::is_neutral_artist(&album.album_artist) {
            search.artist.clone()
        } else {
            album.album_artist
        },
        release_mbid: ctx.release_mbid,
        remote_cover_url: album.remote_cover_url.filter(|url| is_web_url(url)),
        context,
    })
}

/// A cover found online, by how it was matched.
enum Found {
    Album(String),
    Song(String),
    Approximate(String),
}

/// Nothing was found, but not every store answered.
struct Unanswered;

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
) -> Result<Option<Found>, Unanswered> {
    if let Some(mbid) = &lookup.release_mbid
        && let Some(url) = sources.stores.release_front_url(mbid).await
    {
        return Ok(Some(Found::Album(url)));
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
        return Ok(Some(Found::Album(url)));
    }
    let mut nothing = Ok(None);
    if search.is_youtube {
        let release =
            sources
                .stores
                .find_release_cover(&search.title, &search.artist, search.duration_ms);
        match release.await {
            metadata::ReleaseCover::Found { thumbnail_url, .. } => {
                return Ok(Some(Found::Song(thumbnail_url)));
            }
            metadata::ReleaseCover::NotFound => {}
            metadata::ReleaseCover::Unanswered => nothing = Err(Unanswered),
        }
    } else {
        let song = sources
            .stores
            .find_song_cover(&search.artist, &search.title)
            .await;
        if let Some(url) = song.and_then(public_url) {
            return Ok(Some(Found::Song(url)));
        }
    }
    if metadata::cover_query::is_unknown_album(&lookup.album) {
        return nothing;
    }
    // The closest match asks the same stores again.
    if sources.stores.went_unanswered() {
        return nothing;
    }
    let closest = sources
        .stores
        .find_closest_cover_for_album(&lookup.album, &lookup.artist, &lookup.context, sources.mb)
        .await;
    let Some(closest) = closest else {
        return nothing;
    };
    info!(
        "Discord cover for '{}': approximate match '{}'",
        lookup.album, closest.title
    );
    Ok(public_url(closest).map(Found::Approximate))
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

/// Keeps the public address of a cover that was found for one song without an album.
///
/// Waits for a search that runs for the song, so that its outcome cannot replace this cover.
pub(crate) async fn remember_song_cover(
    db: &storage::Database,
    cache: &RwLock<DiscordCoverCache>,
    title: &str,
    artist: &str,
    url: &str,
) {
    let keys = parse_discord_metadata_keys(title, artist, "");
    let song_key = keys.song_key();
    let flight = LOOKUP_LOCKS.get(keys.cache_key.as_str());
    let _turn = flight.lock().await;
    cache.write_safe().insert_for_album(&song_key, None, url);
    save_lookup(db, &song_key, None, Some(url), SAVED_COVER_TTL_SECS).await;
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

/// The address known without asking a store, or that none was found lately. Order: memory cache,
/// the album's saved `remote_cover_url`, then a saved lookup that has not expired.
async fn known_cover(
    sources: &CoverSources<'_>,
    search: &CoverSearch,
    lookup: &CoverLookup,
) -> ControlFlow<Option<String>> {
    let (key, song_key) = (&search.cache_key, &search.song_key());
    let album_id = lookup.album_id;
    let album_key = album_cache_key(album_id);
    let cached = {
        let cache = sources.cache.read_safe();
        [album_key.as_ref(), Some(key), Some(song_key)]
            .into_iter()
            .flatten()
            .find_map(|key| cache.get(key))
            .map(str::to_string)
    };
    if cached.is_some() {
        return ControlFlow::Break(cached);
    }
    if let Some(url) = &lookup.remote_cover_url {
        let mut cache = sources.cache.write_safe();
        cache.insert_album_and_key(album_id, key, url);
        return ControlFlow::Break(Some(url.clone()));
    }
    for saved_key in [key, song_key] {
        match sources.db.discord_cover_lookup(saved_key).await {
            Ok(Some(saved)) => {
                let mut cache = sources.cache.write_safe();
                match &saved {
                    Some(url) => cache.insert_for_album(saved_key, album_id, url),
                    None => cache.remember_miss(saved_key.clone(), album_id),
                }
                return ControlFlow::Break(saved);
            }
            Ok(None) => {}
            Err(e) => warn!("Failed to read the saved Discord cover lookup: {e}"),
        }
    }
    ControlFlow::Continue(())
}

/// Caches and saves what the stores found, and returns the cover to show. A cover of the whole
/// album is kept under the album's key, that of one song only under the song's key.
async fn keep_found(
    sources: &CoverSources<'_>,
    search: &CoverSearch,
    lookup: &CoverLookup,
    found: Found,
) -> String {
    let (key, song_key) = (&search.cache_key, &search.song_key());
    let album_id = lookup.album_id;
    let (saved_key, url) = match found {
        Found::Song(url) if !album_names_song(&lookup.album, &search.title) => {
            let mut cache = sources.cache.write_safe();
            cache.insert_for_album(song_key, album_id, &url);
            (song_key, url)
        }
        // Not saved with the album, so a later exact match can replace it.
        Found::Approximate(url) => {
            let mut cache = sources.cache.write_safe();
            cache.insert_album_and_key(album_id, key, &url);
            (key, url)
        }
        Found::Album(url) | Found::Song(url) => {
            info!("Discord cover for '{}': exact match", lookup.album);
            if let Some(id) = album_id {
                match sources.db.fill_album_remote_cover_url(id, &url).await {
                    Ok(true) => {}
                    Ok(false) => {
                        if let Some(saved) = cache_saved_album_cover(sources, album_id, key).await {
                            return saved;
                        }
                    }
                    Err(e) => warn!("Failed to save the Discord cover of album #{id}: {e}"),
                }
            }
            let mut cache = sources.cache.write_safe();
            cache.insert_album_and_key(album_id, key, &url);
            if album_id.is_some() {
                return url;
            }
            (key, url)
        }
    };
    save_lookup(
        sources.db,
        saved_key,
        album_id,
        Some(&url),
        SAVED_COVER_TTL_SECS,
    )
    .await;
    url
}

/// What [`known_cover`] knows, or else what the stores answer.
pub(super) async fn find_discord_cover(
    sources: CoverSources<'_>,
    search: &CoverSearch,
) -> Option<String> {
    let flight = LOOKUP_LOCKS.get(search.cache_key.as_str());
    let _turn = flight.lock().await;

    let song_key = search.song_key();
    if sources.cache.read_safe().recently_missed(&song_key) {
        return None;
    }
    let lookup = resolve_cover_lookup(sources.db, search).await;
    if let ControlFlow::Break(known) = known_cover(&sources, search, &lookup).await {
        return known;
    }

    // Counts only this search: another one's answers must not hide that this one was offline.
    let stores = sources.stores.counting_own_answers();
    let own = CoverSources {
        stores: &stores,
        ..sources
    };
    let found = search_stores(&own, &lookup, search).await;
    let album_id = lookup.album_id;
    if let Some(url) = cache_saved_album_cover(&sources, album_id, &search.cache_key).await {
        return Some(url);
    }
    // Offline is not "no cover": only a store that answered can say so.
    let was_answered = found.is_ok() && stores.answered_requests() > 0;
    if let Some(found) = found.ok().flatten() {
        return Some(keep_found(&sources, search, &lookup, found).await);
    }
    info!("Discord cover for '{}': none found", lookup.album);
    if was_answered {
        save_lookup(sources.db, &song_key, album_id, None, SAVED_MISS_TTL_SECS).await;
    }
    let mut cache = sources.cache.write_safe();
    cache.remember_miss(song_key, album_id);
    None
}
