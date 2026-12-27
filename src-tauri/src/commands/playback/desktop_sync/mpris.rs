//! Track details for the system media controls.

use super::*;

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

pub(crate) fn parse_discord_metadata_keys(
    title: &str,
    artist: &str,
    album: &str,
) -> ParsedMetadataKeys {
    let is_generic_album = metadata::cover_query::is_unknown_album(album)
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
        && let Some((a, t)) = effective_title.split_once(" - ")
    {
        effective_artist = a.trim().to_string();
        effective_title = t.trim().to_string();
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

/// Synchronizes currently playing track metadata to MPRIS and Discord Rich Presence.
/// Blocking: asks the engine for its state.
pub fn sync_mpris_from_queue_item(item: &QueueItem, state: &AppState) {
    let meta_seq = state.integrations.next_metadata_seq();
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

        if let Some(tid) = item.track_id {
            let has_cached_art = cached_art.is_some();
            let controls = Arc::clone(&state.integrations.media_controls);
            let st = state.clone();
            let t = title.clone();
            let a = artist.clone();
            let alb = album.clone();
            state.rt.spawn(async move {
                // The cached picture is that of the album. A song may show its own instead.
                let paths = st.db.get_track_cover_paths(tid).await.ok().flatten();
                if has_cached_art && paths.is_none_or(|(_, album_cover)| album_cover.is_some()) {
                    return;
                }
                let origin = crate::media_protocol::media_origin();
                let media_url = format!("{origin}/cover/track/{tid}?s=768");
                if let Some(local_art) = resolve_art_url_for_mpris(&st, Some(&media_url)).await
                    && st.integrations.is_latest_metadata(meta_seq)
                {
                    controls.update_track(desktop_integration::MediaTrackInfo {
                        title: t,
                        artist: a,
                        album: alb,
                        duration_ms,
                        art_url: Some(local_art),
                    });
                }
            });
        }
    }

    if let Some(discord) = &state.integrations.discord_rpc {
        let discord_art = cached_art
            .as_ref()
            .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
            .cloned();

        let shown = desktop_integration::DiscordTrackInfo {
            title: keys.effective_title.clone(),
            artist: keys.effective_artist.clone(),
            album,
            duration_ms,
            art_url: discord_art,
        };
        if shown.art_url.is_some() {
            discord.update_track(shown);
        } else {
            let source = SongSource {
                track_id: item.track_id,
                uri: Some(item.uri.clone()),
            };
            show_with_cover_search(state, discord, shown, keys, source);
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
    if track_id.is_none() && state.radio.lock_safe().active.is_some() {
        return Ok(());
    }
    let meta_seq = state.integrations.next_metadata_seq();
    let normalized_art = resolve_art_url_for_mpris(&state, art_url.as_deref()).await;
    if !state.integrations.is_latest_metadata(meta_seq) {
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

        let mut current_track_id = track_id;
        let mut loaded_uri = None;
        let mut queue_uri = None;
        if track_id.is_none() {
            let engine = Arc::clone(&state.engine);
            let titles = [title.clone(), keys.effective_title.clone()];
            (current_track_id, queue_uri, loaded_uri) =
                tokio::task::spawn_blocking(move || playing_track(&engine, &titles)).await?;
            if !state.integrations.is_latest_metadata(meta_seq) {
                return Ok(());
            }
        }
        let mut resolved_album_id = album_id;

        if current_track_id.is_none() {
            if let Some(uri) = &loaded_uri
                && let Ok(Some(rec)) = state.db.find_track_by_path_or_uri(uri).await
            {
                current_track_id = Some(rec.id);
                if resolved_album_id.is_none() {
                    resolved_album_id = rec.album_id;
                }
            }
        } else if resolved_album_id.is_none()
            && let Some(tid) = current_track_id
            && let Ok(Some(rec)) = state.db.get_track_by_id(tid).await
        {
            resolved_album_id = rec.album_id;
        }
        // Songs without an album share one album row, but no cover.
        if metadata::cover_query::is_unknown_album(&album) {
            resolved_album_id = None;
        }

        let mut effective_discord_art = match &normalized_art {
            Some(art) if art.starts_with("http://") || art.starts_with("https://") => {
                state
                    .integrations
                    .discord_covers
                    .write_safe()
                    .insert_album_and_key(resolved_album_id, &keys.cache_key, art);
                Some(art.clone())
            }
            _ => lookup_discord_cached_art(&state, &keys, resolved_album_id, &keys.cache_key),
        };

        if effective_discord_art.is_none()
            && let Some(aid) = resolved_album_id
            && let Ok(Some(alb)) = state.db.get_album_by_id(aid).await
            && !metadata::cover_query::is_unknown_album(&alb.title)
            && let Some(remote_url) = alb
                .remote_cover_url
                .filter(|u| u.starts_with("http://") || u.starts_with("https://"))
        {
            state
                .integrations
                .discord_covers
                .write_safe()
                .insert_album_and_key(Some(aid), &keys.cache_key, &remote_url);
            effective_discord_art = Some(remote_url);
        }

        let shown = desktop_integration::DiscordTrackInfo {
            title: keys.effective_title.clone(),
            artist: keys.effective_artist.clone(),
            album,
            duration_ms,
            art_url: effective_discord_art,
        };
        if shown.art_url.is_some() {
            discord.update_track(shown);
        } else {
            let source = SongSource {
                track_id: current_track_id,
                uri: queue_uri.or(loaded_uri),
            };
            show_with_cover_search(&state, discord, shown, keys, source);
        }

        let state = state.inner().clone();
        tokio::task::spawn_blocking(move || show_discord_status(&state, duration_ms)).await?;
    }

    Ok(())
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
