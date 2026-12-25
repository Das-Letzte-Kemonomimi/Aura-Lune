//! Looks up a cover for the song on air.

use super::*;

async fn validate_remote_art_url(url: Option<String>) -> Option<String> {
    let candidate = url?.trim().to_string();
    if candidate.is_empty() {
        return None;
    }
    metadata::net_guard::ensure_public_https_url(&candidate)
        .await
        .ok()?;
    Some(candidate)
}

/// Shows a song on Discord from a blocking thread, as this asks the engine for its state.
/// Returns `false` when another song has come on air meanwhile.
async fn show_radio_song(
    state: &AppState,
    ctx: &ActiveRadioContext,
    title: String,
    artist: String,
    art_url: Option<String>,
) -> bool {
    let state_bg = state.clone();
    let (stream_id, tag_seq) = (ctx.stream_id, ctx.tag_seq);
    let station = ctx.station_name.clone();
    let shown = tokio::task::spawn_blocking(move || {
        if is_radio_tag_current(&state_bg, stream_id, tag_seq) {
            update_discord_radio_track(&state_bg, title, artist, station, art_url);
        }
    })
    .await;
    if let Err(e) = shown {
        debug!("Could not show the radio song on Discord: {e}");
    }
    is_radio_tag_current(state, stream_id, tag_seq)
}

pub(super) fn spawn_radio_cover_resolution(
    state: &AppState,
    ctx: ActiveRadioContext,
    initial_artist: String,
    initial_title: String,
    cache_key: String,
    initial_station_fetch: bool,
) {
    let state_bg = state.clone();
    state.rt.spawn(async move {
        let api_kind = detect_station_api(&ctx.station_id, &ctx.stream_url);
        let station_meta = if api_kind != StationApiKind::None {
            fetch_station_now_playing(api_kind).await
        } else {
            None
        };

        if !is_radio_tag_current(&state_bg, ctx.stream_id, ctx.tag_seq) {
            return;
        }

        let (artist, title, album, api_art) = match station_meta {
            Some(ref meta) => {
                let a = if meta.artist.is_empty() {
                    initial_artist.clone()
                } else {
                    meta.artist.clone()
                };
                let t = if meta.title.is_empty() {
                    initial_title.clone()
                } else {
                    meta.title.clone()
                };
                (a, t, meta.album.clone(), meta.art_url.clone())
            }
            None => (
                initial_artist.clone(),
                initial_title.clone(),
                String::new(),
                None,
            ),
        };

        // If the station API provided song details before any ICY tag arrived, surface them cleanly.
        if initial_station_fetch && !artist.is_empty() && !title.is_empty() {
            let mut radio = state_bg.radio.lock_safe();
            if radio.latest_tag.is_none() {
                radio.latest_tag = Some(format!("{artist} - {title}"));
            }
        }

        let mut resolved_art = validate_remote_art_url(api_art).await;

        if resolved_art.is_none() && !artist.is_empty() && !title.is_empty() {
            let lookup_ctx = AlbumLookupContext::default();
            let candidate = state_bg
                .cover_archive
                .find_best_cover_for_album(
                    &album,
                    &artist,
                    Some(&title),
                    &lookup_ctx,
                    Some(&state_bg.mb),
                )
                .await
                .map(|c| {
                    if c.full_url.is_empty() {
                        c.thumbnail_url
                    } else {
                        c.full_url
                    }
                });
            resolved_art = validate_remote_art_url(candidate).await;
        }

        if !is_radio_tag_current(&state_bg, ctx.stream_id, ctx.tag_seq) {
            return;
        }

        let Some(art_url) = resolved_art else {
            debug!(
                "No song-specific cover found for radio stream '{}' ('{} - {}'); keeping station fallback",
                ctx.station_name, artist, title
            );
            if initial_station_fetch && !artist.is_empty() && !title.is_empty() {
                let shown = show_radio_song(
                    &state_bg,
                    &ctx,
                    title.clone(),
                    artist.clone(),
                    ctx.default_discord_cover_url.clone(),
                );
                if !shown.await {
                    return;
                }
                let fallback_mpris = resolve_default_mpris_art(&state_bg, &ctx).await;
                if is_radio_tag_current(&state_bg, ctx.stream_id, ctx.tag_seq) {
                    update_mpris_radio_track(
                        &state_bg,
                        title,
                        artist,
                        ctx.station_name.clone(),
                        fallback_mpris,
                    );
                }
            }
            return;
        };

        state_bg.radio.lock_safe().latest_cover = Some((ctx.stream_id, art_url.clone()));

        let effective_cache_key = if !cache_key.is_empty() {
            cache_key
        } else if !artist.is_empty() && !title.is_empty() {
            format!(
                "{}---{}",
                artist.trim().to_lowercase(),
                title.trim().to_lowercase()
            )
        } else {
            String::new()
        };
        if !effective_cache_key.is_empty() {
            state_bg.integrations.discord_covers.write_safe().insert(effective_cache_key, art_url.clone());
        }

        let display_title = if title.is_empty() {
            ctx.station_name.clone()
        } else {
            title
        };
        let display_artist = if artist.is_empty() {
            ctx.station_name.clone()
        } else {
            artist
        };

        let shown = show_radio_song(
            &state_bg,
            &ctx,
            display_title.clone(),
            display_artist.clone(),
            Some(art_url.clone()),
        );
        if !shown.await {
            return;
        }
        update_mpris_radio_track(
            &state_bg,
            display_title,
            display_artist,
            ctx.station_name.clone(),
            Some(art_url),
        );
    });
}
