use super::super::error::CommandError;
use crate::AppState;
use desktop_integration::HostBridgeError;
use domain::queue::QueueItem;
use domain::PlaybackState;
use tauri::State;
use tracing::info;

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

static MPRIS_METADATA_SEQ: AtomicU64 = AtomicU64::new(1);

/// Synchronizes playback state changes to desktop integrations (MPRIS D-Bus and Discord RPC).
pub fn sync_desktop_playback_state(state: &AppState, new_state: PlaybackState) {
    state
        .integrations
        .media_controls
        .update_playback_status(new_state);

    let Some(discord) = &state.integrations.discord_rpc else {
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

/// Resolves media-protocol cover URLs (at `768` px thumbnail resolution) or HTTP(S)/local paths
/// to an MPRIS/SMTC-compatible URI (`file://` or `http(s)://`), dropping `data:` URIs.
pub async fn resolve_art_url_for_mpris(state: &AppState, art_url: Option<&str>) -> Option<String> {
    let url = art_url?.trim();
    if url.is_empty() || url.starts_with("data:") {
        return None;
    }
    if crate::media_protocol::is_media_url(url) {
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
    state
        .integrations
        .discord_covers
        .read()
        .ok()
        .and_then(|cache| {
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
    let meta_seq = MPRIS_METADATA_SEQ.fetch_add(1, Ordering::Relaxed) + 1;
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

    if state.integrations.media_controls.is_active() {
        let track_info = desktop_integration::MediaTrackInfo {
            title: title.clone(),
            artist: artist.clone(),
            album: album.clone(),
            duration_ms,
            art_url: cached_art.clone(),
        };
        state.integrations.media_controls.update_track(track_info);
        state
            .integrations
            .media_controls
            .update_playback_status(state.engine.state());

        if cached_art.is_none() {
            if let Some(tid) = item.track_id {
                let controls = Arc::clone(&state.integrations.media_controls);
                let st = state.clone();
                let t = title.clone();
                let a = artist.clone();
                let alb = album.clone();
                state.rt.spawn(async move {
                    let origin = crate::media_protocol::media_origin();
                    let media_url = format!("{origin}/cover/track/{tid}?s=768");
                    if let Some(local_art) = resolve_art_url_for_mpris(&st, Some(&media_url)).await
                    {
                        if MPRIS_METADATA_SEQ.load(Ordering::Relaxed) == meta_seq {
                            controls.update_track(desktop_integration::MediaTrackInfo {
                                title: t,
                                artist: a,
                                album: alb,
                                duration_ms,
                                art_url: Some(local_art),
                            });
                        }
                    }
                });
            }
        }
    }

    if let Some(discord) = &state.integrations.discord_rpc {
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
    let meta_seq = MPRIS_METADATA_SEQ.fetch_add(1, Ordering::Relaxed) + 1;
    let normalized_art = resolve_art_url_for_mpris(&state, art_url.as_deref()).await;
    if MPRIS_METADATA_SEQ.load(Ordering::Relaxed) != meta_seq {
        return Ok(());
    }

    if state.integrations.media_controls.is_active() {
        state
            .integrations
            .media_controls
            .update_track(desktop_integration::MediaTrackInfo {
                title: title.clone(),
                artist: artist.clone(),
                album: album.clone(),
                duration_ms,
                art_url: normalized_art.clone(),
            });
    }

    if let Some(discord) = &state.integrations.discord_rpc {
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
                if let Ok(mut cache) = state.integrations.discord_covers.write() {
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
                        if let Ok(mut cache) = state.integrations.discord_covers.write() {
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
        .integrations
        .discord_covers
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
    let cache = state.integrations.discord_covers.clone();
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
        if found.is_none() {
            if let Some(closest) = cover_archive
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
        }

        let best_url = found.filter(|u| u.starts_with("http://") || u.starts_with("https://"));
        let Some(best_url) = best_url else {
            info!("Discord cover for '{}': none found", lookup.album);
            if let Ok(mut c) = cache.write() {
                c.remember_miss(cache_key);
            }
            return;
        };
        if !approximate {
            info!("Discord cover for '{}': exact match", lookup.album);
            if let Some(aid) = lookup.album_id {
                let _ = db.set_album_remote_cover_url(aid, Some(&best_url)).await;
            }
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

/// Host playback coordinator wiring MPRIS & FIFO/Unix-socket controls to `src-tauri`'s handlers
/// so desktop controls persist queue cursors, session state, radio polling, and Discord RPC identically to the UI.
pub struct HostPlaybackBridge {
    fallback: desktop_integration::EngineHostBridge,
    slot: std::sync::OnceLock<(AppState, tauri::AppHandle)>,
}

impl HostPlaybackBridge {
    pub fn new(engine: std::sync::Arc<audio_engine::AudioEngine>) -> Self {
        Self {
            fallback: desktop_integration::EngineHostBridge::new(engine),
            slot: std::sync::OnceLock::new(),
        }
    }

    /// Attaches the initialized `AppState` and `AppHandle` once startup completes.
    pub fn attach(&self, state: AppState, app_handle: tauri::AppHandle) {
        let _ = self.slot.set((state, app_handle));
    }
}

impl desktop_integration::PlaybackHostBridge for HostPlaybackBridge {
    fn play(&self) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.play();
        };
        super::play_internal(state).map_err(HostBridgeError::host)
    }

    fn pause(&self) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.pause();
        };
        super::pause_internal(state).map_err(HostBridgeError::host)
    }

    fn play_pause(&self) -> Result<PlaybackState, HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.play_pause();
        };
        if state.engine.state() == PlaybackState::Playing {
            super::pause_internal(state).map_err(HostBridgeError::host)?;
            Ok(PlaybackState::Paused)
        } else {
            super::play_internal(state).map_err(HostBridgeError::host)?;
            Ok(PlaybackState::Playing)
        }
    }

    fn stop(&self) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.stop();
        };
        super::stop_internal(state).map_err(HostBridgeError::host)
    }

    fn next(&self) -> Result<Option<QueueItem>, HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.next();
        };
        crate::commands::queue::play_next_internal(state).map_err(HostBridgeError::host)
    }

    fn previous(&self) -> Result<Option<QueueItem>, HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.previous();
        };
        crate::commands::queue::play_previous_internal(state).map_err(HostBridgeError::host)
    }

    fn seek_to(&self, position_ms: u64) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.seek_to(position_ms);
        };
        super::seek_internal(state, position_ms, Some(true)).map_err(HostBridgeError::host)
    }

    fn seek_by(&self, offset_ms: i64) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.seek_by(offset_ms);
        };
        let cur = state
            .engine
            .position()
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let dur = state
            .engine
            .duration()
            .map(|d| d.as_millis() as i64)
            .unwrap_or(i64::MAX);
        let target = cur.saturating_add(offset_ms).clamp(0, dur.max(0)) as u64;
        super::seek_internal(state, target, Some(true)).map_err(HostBridgeError::host)
    }

    fn set_loop_mode(&self, mode: domain::queue::LoopMode) {
        let Some((state, _)) = self.slot.get() else {
            self.fallback.set_loop_mode(mode);
            return;
        };
        state.engine.set_loop_mode(mode);
        crate::commands::queue::persist_queue_cursor(state);
    }

    fn set_shuffle(&self, enabled: bool) {
        let Some((state, _)) = self.slot.get() else {
            self.fallback.set_shuffle(enabled);
            return;
        };
        state.engine.set_shuffle(enabled);
        crate::commands::queue::persist_queue_cursor(state);
    }

    fn set_volume(&self, volume: f64) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.set_volume(volume);
        };
        state
            .engine
            .set_volume(volume)
            .map_err(HostBridgeError::from)?;
        state.integrations.mpris_volume.schedule_update(
            &state.integrations.media_controls,
            &state.rt,
            volume,
        );
        state.session_saver.request_periodic_save();
        Ok(())
    }

    fn set_rate_ratio(&self, rate: f64) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.set_rate_ratio(rate);
        };
        state
            .engine
            .set_rate_ratio(rate)
            .map_err(HostBridgeError::from)
    }

    fn open_uri(&self, uri: &str) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.open_uri(uri);
        };
        state.engine.load_uri(uri).map_err(HostBridgeError::from)?;
        super::clear_radio_state(state);
        let queue_item = state.rt.block_on(super::resolve_queue_item(uri, state));
        state.engine.set_active_item(queue_item.clone());
        state
            .engine
            .play_with_fade(true)
            .map_err(HostBridgeError::from)?;
        sync_mpris_from_queue_item(&queue_item, state);
        crate::commands::queue::persist_queue_state(state);
        state.session_saver.request_save();
        Ok(())
    }

    fn quit(&self) {
        let Some((_, app_handle)) = self.slot.get() else {
            self.fallback.quit();
            return;
        };
        app_handle.exit(0);
    }
}
