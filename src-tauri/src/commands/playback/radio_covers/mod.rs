mod resolution;
mod stations;

use super::{ActiveRadioContext, PLAYBACK_STATION_FALLBACK};
use crate::AppState;
use audio_engine::sync::{LockExt, RwLockExt};
use domain::PlaybackState;
use metadata::AlbumLookupContext;
use serde_json::Value;
use std::sync::atomic::Ordering;
use std::time::Duration;
use tracing::debug;

use resolution::spawn_radio_cover_resolution;
use stations::fetch_station_now_playing;
pub use stations::*;

/// Parses an ICY stream tag (`"Artist - Title"` or plain title) into `(artist, title)`.
pub fn parse_icy_tag(tag: &str, station_name: &str) -> (String, String) {
    let trimmed = tag.trim();
    if let Some((artist, title)) = trimmed.split_once(" - ") {
        let a = artist.trim();
        let t = title.trim();
        if !a.is_empty() && !t.is_empty() {
            return (a.to_string(), t.to_string());
        }
    }
    let fallback_station = if station_name.trim().is_empty() {
        PLAYBACK_STATION_FALLBACK.to_string()
    } else {
        station_name.trim().to_string()
    };
    (fallback_station, trimmed.to_string())
}

async fn resolve_default_mpris_art(state: &AppState, ctx: &ActiveRadioContext) -> Option<String> {
    if let Some(ref local_or_media) = ctx.default_cover_url
        && crate::media_protocol::is_media_url(local_or_media)
        && let Some(resolved) = super::resolve_art_url_for_mpris(state, Some(local_or_media)).await
    {
        return Some(resolved);
    }
    ctx.default_discord_cover_url.clone()
}

fn update_discord_radio_track(
    state: &AppState,
    title: String,
    artist: String,
    album: String,
    art_url: Option<String>,
) {
    let Some(discord) = &state.integrations.discord_rpc else {
        return;
    };
    discord.update_track(desktop_integration::DiscordTrackInfo {
        title,
        artist,
        album,
        duration_ms: 0,
        art_url,
    });
    let cur_state = state.engine.state();
    let effective_state = if cur_state == PlaybackState::Stopped {
        PlaybackState::Playing
    } else {
        cur_state
    };
    discord.update_playback_status(effective_state, 0, 0);
}

fn update_mpris_radio_track(
    state: &AppState,
    title: String,
    artist: String,
    album: String,
    art_url: Option<String>,
) {
    state
        .integrations
        .media_controls
        .update_track(desktop_integration::MediaTrackInfo {
            title,
            artist,
            album,
            duration_ms: 0,
            art_url,
        });
}

/// Syncs initial station metadata and default artwork immediately after `load_radio_stream`.
pub fn sync_initial_station_and_spawn_api(state: &AppState, ctx: ActiveRadioContext) {
    update_discord_radio_track(
        state,
        ctx.station_name.clone(),
        ctx.station_name.clone(),
        PLAYBACK_STATION_FALLBACK.to_string(),
        ctx.default_discord_cover_url.clone(),
    );

    if state.integrations.media_controls.is_active() {
        let state_c = state.clone();
        let ctx_c = ctx.clone();
        let m = std::sync::Arc::clone(&state.integrations.media_controls);
        state.rt.spawn(async move {
            let art_url = resolve_default_mpris_art(&state_c, &ctx_c).await;
            m.update_track(desktop_integration::MediaTrackInfo {
                title: ctx_c.station_name.clone(),
                artist: ctx_c.station_name.clone(),
                album: PLAYBACK_STATION_FALLBACK.to_string(),
                duration_ms: 0,
                art_url,
            });
            m.update_playback_status(PlaybackState::Playing);
        });
    }

    if detect_station_api(&ctx.station_id, &ctx.stream_url) != StationApiKind::None {
        spawn_radio_cover_resolution(
            state,
            ctx,
            String::new(),
            String::new(),
            String::new(),
            true,
        );
    }
}

/// Handles a live stream ICY metadata update: updates Discord/MPRIS immediately with cached or
/// default station art, then resolves song-specific art online if needed.
pub fn handle_radio_tag_update(state: &AppState, station_name: &str, tag: &str) {
    let Some(ctx) = bump_radio_tag_seq(state) else {
        return;
    };

    state.radio.lock_safe().latest_cover = None;

    let station = if !ctx.station_name.trim().is_empty() {
        ctx.station_name.clone()
    } else if !station_name.trim().is_empty() {
        station_name.trim().to_string()
    } else {
        PLAYBACK_STATION_FALLBACK.to_string()
    };

    let (parsed_artist, parsed_title) = parse_icy_tag(tag, &station);
    let has_song_split = tag.contains(" - ");
    let is_station_banner = tag.trim().eq_ignore_ascii_case(&station);

    let cache_key = if has_song_split && !is_station_banner {
        format!(
            "{}---{}",
            parsed_artist.trim().to_lowercase(),
            parsed_title.trim().to_lowercase()
        )
    } else {
        String::new()
    };

    let cached_art = if !cache_key.is_empty() {
        state
            .integrations
            .discord_covers
            .read_safe()
            .get(&cache_key)
            .map(str::to_string)
    } else {
        None
    };

    if let Some(ref hit) = cached_art {
        {
            let mut radio = state.radio.lock_safe();
            if radio
                .active
                .as_ref()
                .is_some_and(|c| c.stream_id == ctx.stream_id && c.tag_seq == ctx.tag_seq)
            {
                radio.latest_cover = Some((ctx.stream_id, hit.clone()));
            }
        }
        update_discord_radio_track(
            state,
            parsed_title.clone(),
            parsed_artist.clone(),
            station.clone(),
            Some(hit.clone()),
        );
        update_mpris_radio_track(
            state,
            parsed_title,
            parsed_artist,
            station,
            Some(hit.clone()),
        );
        return;
    }

    update_discord_radio_track(
        state,
        parsed_title.clone(),
        parsed_artist.clone(),
        station.clone(),
        ctx.default_discord_cover_url.clone(),
    );

    if state.integrations.media_controls.is_active() {
        let state_c = state.clone();
        let ctx_c = ctx.clone();
        let title_c = parsed_title.clone();
        let artist_c = parsed_artist.clone();
        let album_c = station.clone();
        let m = std::sync::Arc::clone(&state.integrations.media_controls);
        state.rt.spawn(async move {
            let fallback_art = resolve_default_mpris_art(&state_c, &ctx_c).await;
            if is_radio_tag_current(&state_c, ctx_c.stream_id, ctx_c.tag_seq) {
                m.update_track(desktop_integration::MediaTrackInfo {
                    title: title_c,
                    artist: artist_c,
                    album: album_c,
                    duration_ms: 0,
                    art_url: fallback_art,
                });
            }
        });
    }

    let api_kind = detect_station_api(&ctx.station_id, &ctx.stream_url);
    let should_search = api_kind != StationApiKind::None || (!is_station_banner && has_song_split);
    if should_search && !parsed_artist.trim().is_empty() && !parsed_title.trim().is_empty() {
        spawn_radio_cover_resolution(state, ctx, parsed_artist, parsed_title, cache_key, false);
    }
}

fn bump_radio_tag_seq(state: &AppState) -> Option<ActiveRadioContext> {
    let mut radio = state.radio.lock_safe();
    let ctx = radio.active.as_mut()?;
    ctx.tag_seq = ctx.tag_seq.saturating_add(1);
    Some(ctx.clone())
}

fn is_radio_tag_current(state: &AppState, stream_id: u64, tag_seq: u64) -> bool {
    state
        .radio
        .lock_safe()
        .active
        .as_ref()
        .is_some_and(|c| c.stream_id == stream_id && c.tag_seq == tag_seq)
}

/// Allocates a fresh monotonic radio stream id.
pub fn next_stream_id() -> u64 {
    static NEXT_STREAM_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    NEXT_STREAM_ID.fetch_add(1, Ordering::Relaxed)
}
