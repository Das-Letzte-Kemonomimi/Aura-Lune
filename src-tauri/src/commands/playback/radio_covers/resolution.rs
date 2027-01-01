//! Looks up a cover for the song on air.

use super::stations::fetch_station_now_playing;
use super::*;

/// The song that the stream's tag names.
pub(super) struct TaggedSong {
    pub(super) artist: String,
    pub(super) title: String,
    /// Where its cover is cached. None when the tag may be no more than the station's name.
    pub(super) cache_key: Option<String>,
}

async fn public_art_url(url: Option<String>) -> Option<String> {
    let url = url?.trim().to_string();
    metadata::net_guard::ensure_public_https_url(&url)
        .await
        .ok()?;
    Some(url)
}

/// Shows a song on Discord from a blocking thread, as this asks the engine for its state.
/// Returns `false` when another song has come on air meanwhile.
async fn show_radio_song(state: &AppState, ctx: &ActiveRadioContext, song: MediaTrackInfo) -> bool {
    let shown_ctx = ctx.clone();
    let shown = state.run_blocking(move |state| {
        // Bound first, so that the lock is not held while Discord is updated.
        let on_air = state.radio.lock_safe().is_on_air(&shown_ctx);
        if on_air {
            show_on_discord(state, song);
        }
    });
    if let Err(e) = shown.await {
        debug!("Could not show the radio song on Discord: {e}");
    }
    state.radio.lock_safe().is_on_air(ctx)
}

/// Resolves the cover of the song that the stream's tag names. Without one the station has just
/// started, and only its own service can tell the song.
pub(super) fn spawn_radio_cover_resolution(
    state: &AppState,
    ctx: ActiveRadioContext,
    tagged: Option<TaggedSong>,
) {
    let state_bg = state.clone();
    state
        .rt
        .spawn(async move { resolve_radio_cover(&state_bg, &ctx, tagged).await });
}

async fn resolve_radio_cover(
    state: &AppState,
    ctx: &ActiveRadioContext,
    tagged: Option<TaggedSong>,
) {
    let published = match detect_station_api(&ctx.station_id, &ctx.stream_url) {
        Some(api) => fetch_station_now_playing(api).await.unwrap_or_default(),
        None => StationNowPlaying::default(),
    };
    if !state.radio.lock_safe().is_on_air(ctx) {
        return;
    }

    let is_first_song = tagged.is_none();
    let (tag_artist, tag_title, cache_key) =
        tagged.map_or_default(|song| (song.artist, song.title, song.cache_key));
    let StationNowPlaying {
        title,
        artist,
        album,
        art_url,
    } = published;
    let or = |text: String, fallback: String| if text.is_empty() { fallback } else { text };
    let (artist, title) = (or(artist, tag_artist), or(title, tag_title));
    let is_named = !artist.is_empty() && !title.is_empty();

    // If the station API provided song details before any ICY tag arrived, surface them cleanly.
    if is_first_song && is_named {
        let mut radio = state.radio.lock_safe();
        radio
            .latest_tag
            .get_or_insert_with(|| format!("{artist} - {title}"));
    }

    let mut art_url = public_art_url(art_url).await;
    if art_url.is_none() && is_named {
        let found = state
            .cover_archive
            .find_best_cover_for_album(
                &album,
                &artist,
                Some(&title),
                &AlbumLookupContext::default(),
                Some(&state.mb),
            )
            .await;
        art_url = public_art_url(found.map(|cover| or(cover.full_url, cover.thumbnail_url))).await;
    }

    let Some(art_url) = art_url else {
        debug!(
            "No song-specific cover found for radio stream '{}' ('{artist} - {title}'); keeping station fallback",
            ctx.station_name
        );
        if is_first_song && is_named {
            let mut song = on_air(title, artist, ctx.station_name.clone());
            song.art_url.clone_from(&ctx.default_discord_cover_url);
            if show_radio_song(state, ctx, song.clone()).await {
                show_with_station_cover(state, ctx, song).await;
            }
        }
        return;
    };
    if !state.radio.lock_safe().set_cover(ctx, &art_url) {
        return;
    }

    if let Some(key) = cache_key.or_else(|| is_named.then(|| cover_key(&artist, &title))) {
        let mut covers = state.integrations.discord_covers.write_safe();
        covers.insert_for_album(&key, None, &art_url);
    }

    let station = &ctx.station_name;
    let mut song = on_air(
        or(title, station.clone()),
        or(artist, station.clone()),
        station.clone(),
    );
    song.art_url = Some(art_url);
    if show_radio_song(state, ctx, song.clone()).await {
        state.integrations.media_controls.update_track(song);
    }
}
