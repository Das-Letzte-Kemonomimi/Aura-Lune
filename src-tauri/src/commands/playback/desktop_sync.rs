use super::super::error::CommandError;
use crate::AppState;
use domain::queue::QueueItem;
use domain::PlaybackState;
use tauri::State;

/// Synchronizes playback state changes to desktop integrations (MPRIS D-Bus and Discord RPC).
pub fn sync_desktop_playback_state(state: &AppState, new_state: PlaybackState) {
    if let Some(mpris) = &state.mpris {
        let m = mpris.clone();
        state.rt.spawn(async move {
            m.update_playback_status(new_state).await;
        });
    }

    let Some(discord) = &state.discord_rpc else {
        return;
    };

    if new_state == PlaybackState::Stopped {
        discord.clear_activity();
        return;
    }

    let pos = state
        .engine
        .position()
        .map(|p| p.as_millis() as u64)
        .unwrap_or(0);
    let dur = state
        .engine
        .duration()
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    discord.update_playback_status(new_state, pos, dur);
}

pub fn normalize_art_url(art_url: Option<&str>) -> Option<String> {
    let url = art_url?.trim();
    if url.is_empty() || url.starts_with("data:") {
        return None;
    }
    if url.starts_with("http://") || url.starts_with("https://") {
        return Some(url.to_string());
    }
    // The local cover goes to the desktop shell (MPRIS): existing image files only.
    let path = super::super::paths::ensure_readable(
        &audio_engine::uri::local_path(url),
        super::super::paths::IMAGE_EXTENSIONS,
    )
    .ok()?;
    Some(audio_engine::uri::media_uri(&path.to_string_lossy()))
}

/// Resolves `auralune-media://localhost/cover/...` (at `768` px thumbnail resolution) or HTTP(S)/local paths
/// to an MPRIS-compatible URI (`file://` or `http(s)://`), dropping `data:` URIs.
pub async fn resolve_art_url_for_mpris(state: &AppState, art_url: Option<&str>) -> Option<String> {
    let url = art_url?.trim();
    if url.is_empty() || url.starts_with("data:") {
        return None;
    }
    if url.starts_with("auralune-media://") {
        let route = crate::media_protocol::parse_media_route(url)?;
        let path = crate::media_protocol::resolve_cover_thumbnail_path(
            state,
            &route,
            Some(crate::media_protocol::LARGE_COVER_SIZE),
        )
        .await?;
        return Some(audio_engine::uri::media_uri(&path.to_string_lossy()));
    }
    normalize_art_url(Some(url))
}

struct ParsedMetadataKeys {
    effective_artist: String,
    effective_title: String,
    is_generic_album: bool,
    cache_key: String,
}

fn parse_discord_metadata_keys(title: &str, artist: &str, album: &str) -> ParsedMetadataKeys {
    let is_generic_album = album.trim().is_empty()
        || album == "Auralune Player"
        || album == "Auralune Library"
        || album == "Live Stream"
        || album == "Internet Radio"
        || album == "Radio internetowe"; // Polish name in queues saved by older versions

    let mut effective_artist = artist.trim().to_string();
    let mut effective_title = title.trim().to_string();
    if (matches!(effective_artist.as_str(), "Local File" | "Plik lokalny")
        || effective_artist.is_empty())
        && effective_title.contains(" - ")
    {
        if let Some((a, t)) = effective_title.split_once(" - ") {
            effective_artist = a.trim().to_string();
            effective_title = t.trim().to_string();
        }
    }

    let title_key = format!(
        "{}---{}",
        effective_artist.trim().to_lowercase(),
        effective_title.trim().to_lowercase()
    );
    let cache_key = if !is_generic_album {
        format!(
            "{}---{}",
            effective_artist.trim().to_lowercase(),
            album.trim().to_lowercase()
        )
    } else {
        title_key
    };

    ParsedMetadataKeys {
        effective_artist,
        effective_title,
        is_generic_album,
        cache_key,
    }
}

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

fn lookup_discord_cached_art(
    state: &AppState,
    keys: &ParsedMetadataKeys,
    album_id: Option<i64>,
    cache_key: &str,
) -> Option<String> {
    state.discord_cover_cache.read().ok().and_then(|cache| {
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
    })
}

/// Synchronizes currently playing track metadata to MPRIS and Discord Rich Presence.
pub fn sync_mpris_from_queue_item(item: &QueueItem, state: &AppState) {
    let title = item.title.clone();
    let artist = item.artist.clone();
    let album = item.album.clone().unwrap_or_default();
    let duration_ms = if item.duration_ms > 0 {
        item.duration_ms
    } else {
        state
            .engine
            .duration()
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    };

    let keys = parse_discord_metadata_keys(&title, &artist, &album);
    let cached_art = lookup_discord_cached_art(state, &keys, None, &keys.cache_key);

    if let Some(mpris) = &state.mpris {
        let m = mpris.clone();
        let track_info = desktop_integration::MprisTrackInfo {
            title: title.clone(),
            artist: artist.clone(),
            album: album.clone(),
            duration_ms,
            art_url: cached_art.clone(),
        };
        state.rt.spawn(async move {
            m.update_track(track_info).await;
            m.update_playback_status(PlaybackState::Playing).await;
        });
    }

    if let Some(discord) = &state.discord_rpc {
        let discord_art = cached_art
            .as_ref()
            .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
            .cloned();

        discord.update_track(desktop_integration::DiscordTrackInfo {
            title,
            artist,
            album: album.clone(),
            duration_ms,
            art_url: discord_art.clone(),
        });

        if discord_art.is_none()
            && (!keys.effective_artist.trim().is_empty()
                || !album.trim().is_empty()
                || !keys.effective_title.trim().is_empty())
        {
            spawn_discord_cover_search(
                state,
                discord,
                desktop_integration::DiscordTrackInfo {
                    title: keys.effective_title,
                    artist: keys.effective_artist,
                    album,
                    duration_ms,
                    art_url: None,
                },
                !keys.is_generic_album,
                keys.cache_key,
                item.track_id,
            );
        }
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn update_mpris_metadata(
    title: String,
    artist: String,
    album: String,
    duration_ms: u64,
    art_url: Option<String>,
    track_id: Option<i64>,
    album_id: Option<i64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    if track_id.is_none() && state.radio.lock().ok().is_some_and(|r| r.active.is_some()) {
        return Ok(());
    }
    let normalized_art = resolve_art_url_for_mpris(&state, art_url.as_deref()).await;

    if let Some(mpris) = &state.mpris {
        let m = mpris.clone();
        let t_clone = title.clone();
        let a_clone = artist.clone();
        let al_clone = album.clone();
        let art_clone = normalized_art.clone();
        state.rt.spawn(async move {
            m.update_track(desktop_integration::MprisTrackInfo {
                title: t_clone,
                artist: a_clone,
                album: al_clone,
                duration_ms,
                art_url: art_clone,
            })
            .await;
        });
    }

    if let Some(discord) = &state.discord_rpc {
        let keys = parse_discord_metadata_keys(&title, &artist, &album);

        let mut current_track_id = track_id.or_else(|| {
            state.engine.with_queue(|q| {
                q.current_item()
                    .filter(|i| {
                        i.title.trim() == title.trim()
                            || i.title.trim() == keys.effective_title.trim()
                    })
                    .and_then(|i| i.track_id)
            })
        });
        let mut resolved_album_id = album_id;

        if current_track_id.is_none() {
            if let Some(uri) = state.engine.current_uri() {
                if let Ok(Some(rec)) = state.db.find_track_by_path_or_uri(&uri).await {
                    current_track_id = Some(rec.id);
                    if resolved_album_id.is_none() {
                        resolved_album_id = rec.album_id;
                    }
                }
            }
        } else if resolved_album_id.is_none() {
            if let Some(tid) = current_track_id {
                if let Ok(Some(rec)) = state.db.get_track_by_id(tid).await {
                    resolved_album_id = rec.album_id;
                }
            }
        }

        let mut effective_discord_art = match &normalized_art {
            Some(art) if art.starts_with("http://") || art.starts_with("https://") => {
                if let Ok(mut cache) = state.discord_cover_cache.write() {
                    cache.insert_album_and_key(resolved_album_id, &keys.cache_key, art);
                }
                Some(art.clone())
            }
            _ => lookup_discord_cached_art(&state, &keys, resolved_album_id, &keys.cache_key),
        };

        if effective_discord_art.is_none() {
            if let Some(aid) = resolved_album_id {
                if let Ok(Some(alb)) = state.db.get_album_by_id(aid).await {
                    if let Some(remote_url) = alb
                        .remote_cover_url
                        .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
                    {
                        if let Ok(mut cache) = state.discord_cover_cache.write() {
                            cache.insert_album_and_key(Some(aid), &keys.cache_key, &remote_url);
                        }
                        effective_discord_art = Some(remote_url);
                    }
                }
            }
        }

        discord.update_track(desktop_integration::DiscordTrackInfo {
            title,
            artist,
            album: album.clone(),
            duration_ms,
            art_url: effective_discord_art.clone(),
        });

        let cur_state = state.engine.state();
        let effective_state = if cur_state == PlaybackState::Stopped {
            PlaybackState::Playing
        } else {
            cur_state
        };
        let pos = state
            .engine
            .position()
            .map(|p| p.as_millis() as u64)
            .unwrap_or(0);
        let dur = if duration_ms > 0 {
            duration_ms
        } else {
            state
                .engine
                .duration()
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0)
        };
        discord.update_playback_status(effective_state, pos, dur);

        if effective_discord_art.is_none()
            && (!keys.effective_artist.trim().is_empty()
                || !album.trim().is_empty()
                || !keys.effective_title.trim().is_empty())
        {
            spawn_discord_cover_search(
                &state,
                discord,
                desktop_integration::DiscordTrackInfo {
                    title: keys.effective_title,
                    artist: keys.effective_artist,
                    album,
                    duration_ms,
                    art_url: None,
                },
                !keys.is_generic_album,
                keys.cache_key,
                current_track_id,
            );
        }
    }

    Ok(())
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
    lookup.context = super::super::metadata::album_lookup_context_from_storage(&ctx);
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
pub(super) fn spawn_discord_cover_search(
    state: &AppState,
    discord: &std::sync::Arc<desktop_integration::DiscordRpcController>,
    track: desktop_integration::DiscordTrackInfo,
    search_album: bool,
    cache_key: String,
    track_id: Option<i64>,
) {
    let missed = state
        .discord_cover_cache
        .write()
        .map(|mut c| c.recently_missed(&cache_key))
        .unwrap_or(false);
    if !discord.get_status().enabled || missed {
        return;
    }
    let discord = discord.clone();
    let cover_archive = state.cover_archive.clone();
    let mb = state.mb.clone();
    let db = state.db.clone();
    let cache = state.discord_cover_cache.clone();
    state.rt.spawn(async move {
        let lookup = resolve_cover_lookup(&db, &track, search_album, track_id).await;
        if let Some(akey) = album_cache_key(lookup.album_id) {
            if let Ok(c) = cache.read() {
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
            if let Ok(mut c) = cache.write() {
                c.insert_album_and_key(lookup.album_id, &cache_key, &persisted);
            }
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
                .map(|c| {
                    if c.thumbnail_url.is_empty() {
                        c.full_url
                    } else {
                        c.thumbnail_url
                    }
                });
        }

        let best_url = found.filter(|u| u.starts_with("http://") || u.starts_with("https://"));
        let Some(best_url) = best_url else {
            if let Ok(mut c) = cache.write() {
                c.remember_miss(cache_key);
            }
            return;
        };
        if let Some(aid) = lookup.album_id {
            let _ = db.set_album_remote_cover_url(aid, Some(&best_url)).await;
        }
        if let Ok(mut c) = cache.write() {
            c.insert_album_and_key(lookup.album_id, &cache_key, &best_url);
        }
        discord.update_track(desktop_integration::DiscordTrackInfo {
            art_url: Some(best_url),
            ..track
        });
    });
}
