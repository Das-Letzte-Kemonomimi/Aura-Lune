//! Track details for the system media controls.

use super::*;
use desktop_integration::MediaTrackInfo;

/// How a track is named on Discord and the key its cover is cached under.
pub(crate) struct ParsedMetadataKeys {
    pub(crate) effective_artist: String,
    pub(crate) effective_title: String,
    pub(super) is_generic_album: bool,
    pub(crate) cache_key: String,
}

impl ParsedMetadataKeys {
    /// The key for what holds for this song only, not for its whole album.
    pub(crate) fn song_key(&self) -> String {
        song_cache_key(&self.cache_key, &self.effective_title)
    }
}

pub(super) fn song_cache_key(cache_key: &str, title: &str) -> String {
    format!("{cache_key}---{}", title.trim().to_lowercase())
}

/// The key that a cover is cached under: of an album, or of a song without one.
pub(crate) fn cover_key(artist: &str, name: &str) -> String {
    format!(
        "{}---{}",
        artist.trim().to_lowercase(),
        name.trim().to_lowercase()
    )
}

pub(crate) fn parse_discord_metadata_keys(
    title: &str,
    artist: &str,
    album: &str,
) -> ParsedMetadataKeys {
    let is_generic_album = metadata::cover_query::is_unknown_album(album)
        || matches!(
            album,
            "Auralune Player"
                | "Auralune Library"
                | "Live Stream"
                | "Internet Radio"
                | "Radio internetowe" // Polish name in queues saved by older versions
        );

    let (mut artist, mut title) = (artist.trim(), title.trim());
    if matches!(artist, "" | "Local File" | "Plik lokalny")
        && let Some((named_artist, named_title)) = title.split_once(" - ")
    {
        (artist, title) = (named_artist.trim(), named_title.trim());
    }

    ParsedMetadataKeys {
        effective_artist: artist.to_string(),
        effective_title: title.to_string(),
        is_generic_album,
        cache_key: cover_key(artist, if is_generic_album { title } else { album }),
    }
}

/// Synchronizes currently playing track metadata to MPRIS and Discord Rich Presence.
/// Blocking: asks the engine for its state.
pub fn sync_mpris_from_queue_item(item: &QueueItem, state: &AppState) {
    let meta_seq = state.integrations.next_metadata_seq();
    let album = item.album.clone().unwrap_or_default();
    let duration_ms = if item.duration_ms > 0 {
        item.duration_ms
    } else {
        state.engine.duration().map_or(0, |d| d.as_millis() as u64)
    };

    let keys = parse_discord_metadata_keys(&item.title, &item.artist, &album);
    let cached_art = lookup_discord_cached_art(state, &keys, None);

    let controls = &state.integrations.media_controls;
    if controls.is_active() {
        let track_info = MediaTrackInfo {
            title: item.title.clone(),
            artist: item.artist.clone(),
            album: album.clone(),
            duration_ms,
            art_url: cached_art.clone(),
        };
        controls.update_track(track_info.clone());
        controls.update_playback_status(state.engine.state());

        if let Some(track_id) = item.track_id {
            let state_bg = state.clone();
            state.rt.spawn(async move {
                show_library_cover(&state_bg, track_id, track_info, meta_seq).await;
            });
        }
    }

    if let Some(discord) = &state.integrations.discord_rpc {
        let source = SongSource {
            track_id: item.track_id,
            uri: Some(item.uri.clone()),
        };
        let art_url = cached_art.filter(|url| is_web_url(url));
        show_song(state, discord, keys, album, duration_ms, art_url, source);
    }
}

/// Shows the library's cover of a song in the media controls. A cached picture stays when it is
/// that of the song's album; a song may show its own instead.
async fn show_library_cover(
    state: &AppState,
    track_id: i64,
    track_info: MediaTrackInfo,
    meta_seq: u64,
) {
    let paths = state.db.get_track_cover_paths(track_id).await;
    let paths = paths.ok().flatten();
    if track_info.art_url.is_some() && paths.is_none_or(|(_, album_cover)| album_cover.is_some()) {
        return;
    }
    let origin = crate::media_protocol::media_origin();
    let media_url = format!("{origin}/cover/track/{track_id}?s=768");
    if let Some(local_art) = resolve_art_url_for_mpris(state, Some(&media_url)).await
        && state.integrations.is_latest_metadata(meta_seq)
    {
        state
            .integrations
            .media_controls
            .update_track(MediaTrackInfo {
                art_url: Some(local_art),
                ..track_info
            });
    }
}

#[tauri::command]
#[expect(
    clippy::too_many_arguments,
    reason = "a command takes the fields that the page sends"
)]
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
    if track_id.is_none() && state.radio.lock_safe().active.is_some() {
        return Ok(());
    }
    let meta_seq = state.integrations.next_metadata_seq();
    let art_url = resolve_art_url_for_mpris(&state, art_url.as_deref()).await;
    if !state.integrations.is_latest_metadata(meta_seq) {
        return Ok(());
    }

    let keys = parse_discord_metadata_keys(&title, &artist, &album);
    if state.integrations.media_controls.is_active() {
        state
            .integrations
            .media_controls
            .update_track(MediaTrackInfo {
                title: title.clone(),
                artist,
                album: album.clone(),
                duration_ms,
                art_url: art_url.clone(),
            });
    }
    let Some(discord) = &state.integrations.discord_rpc else {
        return Ok(());
    };

    let mut source = SongSource {
        track_id,
        uri: None,
    };
    let mut record = None;
    if track_id.is_none() {
        let titles = [title, keys.effective_title.clone()];
        let playing = state.run_blocking(move |state| playing_track(&state.engine, &titles));
        let (playing_id, queue_uri, loaded_uri) = playing.await?;
        if !state.integrations.is_latest_metadata(meta_seq) {
            return Ok(());
        }
        if let Some(uri) = &loaded_uri {
            record = state.db.find_track_by_path_or_uri(uri).await.ok().flatten();
        }
        source.track_id = playing_id.or(record.as_ref().map(|track| track.id));
        source.uri = queue_uri.or(loaded_uri);
    }
    if album_id.is_none()
        && record.is_none()
        && let Some(id) = source.track_id
    {
        record = state.db.get_track_by_id(id).await.ok().flatten();
    }
    // Songs without an album share one album row, but no cover.
    let album_id = album_id
        .or_else(|| record?.album_id)
        .filter(|_| !metadata::cover_query::is_unknown_album(&album));

    let public_art = match art_url.filter(|url| is_web_url(url)) {
        Some(art) => {
            cache_album_cover(&state, album_id, &keys, &art);
            Some(art)
        }
        None => match lookup_discord_cached_art(&state, &keys, album_id) {
            Some(cached) => Some(cached),
            None => saved_album_cover(&state, album_id, &keys).await,
        },
    };
    show_song(
        &state,
        discord,
        keys,
        album,
        duration_ms,
        public_art,
        source,
    );
    state
        .run_blocking(move |state| show_discord_status(state, duration_ms))
        .await
}

fn cache_album_cover(
    state: &AppState,
    album_id: Option<i64>,
    keys: &ParsedMetadataKeys,
    url: &str,
) {
    state
        .integrations
        .discord_covers
        .write_safe()
        .insert_album_and_key(album_id, &keys.cache_key, url);
}

/// The public cover saved with the album, which is then cached.
async fn saved_album_cover(
    state: &AppState,
    album_id: Option<i64>,
    keys: &ParsedMetadataKeys,
) -> Option<String> {
    let album = state.db.get_album_by_id(album_id?).await.ok()??;
    if metadata::cover_query::is_unknown_album(&album.title) {
        return None;
    }
    let url = album.remote_cover_url.filter(|url| is_web_url(url))?;
    cache_album_cover(state, album_id, keys, &url);
    Some(url)
}

/// The library id of the current queue row when it has one of `titles`. Otherwise the address of
/// that row and the one the engine has loaded, which for a stream may be another. Blocking.
fn playing_track(
    engine: &audio_engine::AudioEngine,
    titles: &[String; 2],
) -> (Option<i64>, Option<String>, Option<String>) {
    let row = engine.with_queue(|q| {
        q.current_item()
            .filter(|i| titles.iter().any(|title| i.title.trim() == title.trim()))
            .map(|i| (i.track_id, i.uri.clone()))
    });
    let (track_id, queue_uri) = row.unzip();
    if let Some(Some(track_id)) = track_id {
        return (Some(track_id), None, None);
    }
    (None, queue_uri, engine.current_uri())
}

/// Shows the engine's state and position on Discord. A stopped engine counts as playing: the
/// details arrive just before the track starts.
fn show_discord_status(state: &AppState, duration_ms: u64) {
    let Some(discord) = &state.integrations.discord_rpc else {
        return;
    };
    let shown_state = match state.engine.state() {
        PlaybackState::Stopped => PlaybackState::Playing,
        current => current,
    };
    let as_ms = |time: Option<std::time::Duration>| time.map_or(0, |t| t.as_millis() as u64);
    let position = as_ms(state.engine.position());
    let duration = if duration_ms > 0 {
        duration_ms
    } else {
        as_ms(state.engine.duration())
    };
    discord.update_playback_status(shown_state, position, duration);
}
