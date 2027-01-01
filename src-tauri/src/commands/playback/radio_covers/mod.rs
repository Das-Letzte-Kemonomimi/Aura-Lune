//! What is on air: the station's song, and its cover on Discord and in the media controls.

mod resolution;
mod stations;

use super::desktop_sync::cover_key;
use super::{ActiveRadioContext, PLAYBACK_STATION_FALLBACK, RadioRuntimeState};
use crate::AppState;
use crate::commands::paths::is_web_url;
use audio_engine::sync::{LockExt, RwLockExt};
use desktop_integration::{DiscordTrackInfo, MediaTrackInfo};
use domain::PlaybackState;
use metadata::AlbumLookupContext;
use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tracing::debug;

use resolution::{TaggedSong, spawn_radio_cover_resolution};
pub use stations::*;

/// Parses an ICY stream tag (`"Artist - Title"` or plain title) into `(artist, title)`.
pub fn parse_icy_tag(tag: &str, station_name: &str) -> (String, String) {
    let tag = tag.trim();
    if let Some((artist, title)) = tag.split_once(" - ") {
        let (artist, title) = (artist.trim(), title.trim());
        if !artist.is_empty() && !title.is_empty() {
            return (artist.to_string(), title.to_string());
        }
    }
    (first_name([station_name]), tag.to_string())
}

/// The first of `names` that is not blank, or what a station without a name is called.
fn first_name<const N: usize>(names: [&str; N]) -> String {
    names
        .into_iter()
        .map(str::trim)
        .find(|name| !name.is_empty())
        .unwrap_or(PLAYBACK_STATION_FALLBACK)
        .to_string()
}

/// What is shown for a song on air, which has no length.
fn on_air(title: String, artist: String, station: String) -> MediaTrackInfo {
    MediaTrackInfo {
        title,
        artist,
        album: station,
        ..MediaTrackInfo::default()
    }
}

/// Blocking: asks the engine for its state.
fn show_on_discord(state: &AppState, song: MediaTrackInfo) {
    let Some(discord) = &state.integrations.discord_rpc else {
        return;
    };
    discord.update_track(DiscordTrackInfo {
        title: song.title,
        artist: song.artist,
        album: song.album,
        duration_ms: song.duration_ms,
        art_url: song.art_url,
    });
    let shown_state = match state.engine.state() {
        PlaybackState::Stopped => PlaybackState::Playing,
        current => current,
    };
    discord.update_playback_status(shown_state, 0, 0);
}

/// Shows `song` with the station's own cover in the media controls, unless the next one is on air
/// by the time the cover is ready.
async fn show_with_station_cover(
    state: &AppState,
    ctx: &ActiveRadioContext,
    mut song: MediaTrackInfo,
) {
    let local = ctx
        .default_cover_url
        .as_deref()
        .filter(|url| crate::media_protocol::is_media_url(url));
    song.art_url = super::resolve_art_url_for_mpris(state, local)
        .await
        .or_else(|| ctx.default_discord_cover_url.clone());
    if state.radio.lock_safe().is_on_air(ctx) {
        state.integrations.media_controls.update_track(song);
    }
}

/// Syncs initial station metadata and default artwork immediately after `load_radio_stream`.
pub fn sync_initial_station_and_spawn_api(state: &AppState, ctx: ActiveRadioContext) {
    let station = on_air(
        ctx.station_name.clone(),
        ctx.station_name.clone(),
        PLAYBACK_STATION_FALLBACK.to_string(),
    );
    show_on_discord(
        state,
        MediaTrackInfo {
            art_url: ctx.default_discord_cover_url.clone(),
            ..station.clone()
        },
    );

    let controls = &state.integrations.media_controls;
    if controls.is_active() {
        let (state_bg, ctx, controls) = (state.clone(), ctx.clone(), controls.clone());
        state.rt.spawn(async move {
            show_with_station_cover(&state_bg, &ctx, station).await;
            controls.update_playback_status(PlaybackState::Playing);
        });
    }

    if detect_station_api(&ctx.station_id, &ctx.stream_url).is_some() {
        spawn_radio_cover_resolution(state, ctx, None);
    }
}

/// Handles a live stream ICY metadata update: updates Discord/MPRIS immediately with cached or
/// default station art, then resolves song-specific art online if needed.
pub fn handle_radio_tag_update(state: &AppState, station_name: &str, tag: &str) {
    let Some(ctx) = state.radio.lock_safe().next_song() else {
        return;
    };

    let station = first_name([&ctx.station_name, station_name]);
    let (artist, title) = parse_icy_tag(tag, &station);
    let names_song = tag.contains(" - ") && !tag.trim().eq_ignore_ascii_case(&station);
    let cache_key = names_song.then(|| cover_key(&artist, &title));
    let song = on_air(title.clone(), artist.clone(), station);

    let cached = cache_key.as_ref().and_then(|key| {
        let covers = state.integrations.discord_covers.read_safe();
        covers.get(key).map(str::to_string)
    });
    if let Some(art_url) = cached {
        state.radio.lock_safe().set_cover(&ctx, &art_url);
        let song = MediaTrackInfo {
            art_url: Some(art_url),
            ..song
        };
        show_on_discord(state, song.clone());
        state.integrations.media_controls.update_track(song);
        return;
    }

    show_on_discord(
        state,
        MediaTrackInfo {
            art_url: ctx.default_discord_cover_url.clone(),
            ..song.clone()
        },
    );
    if state.integrations.media_controls.is_active() {
        let (state_bg, ctx) = (state.clone(), ctx.clone());
        state
            .rt
            .spawn(async move { show_with_station_cover(&state_bg, &ctx, song).await });
    }

    let has_api = detect_station_api(&ctx.station_id, &ctx.stream_url).is_some();
    if (has_api || names_song) && !title.is_empty() {
        let tagged = TaggedSong {
            artist,
            title,
            cache_key,
        };
        spawn_radio_cover_resolution(state, ctx, Some(tagged));
    }
}

impl RadioRuntimeState {
    /// Counts the song that comes on air now, which has no cover yet, and returns its context.
    fn next_song(&mut self) -> Option<ActiveRadioContext> {
        let ctx = self.active.as_mut()?;
        ctx.tag_seq += 1;
        self.latest_cover = None;
        Some(ctx.clone())
    }

    /// Whether neither the station nor its song has changed since `ctx`.
    fn is_on_air(&self, ctx: &ActiveRadioContext) -> bool {
        self.active.as_ref().is_some_and(|active| {
            active.stream_id == ctx.stream_id && active.tag_seq == ctx.tag_seq
        })
    }

    /// Keeps the cover of the song of `ctx`, unless the next one is on air. Returns whether it did.
    fn set_cover(&mut self, ctx: &ActiveRadioContext, url: &str) -> bool {
        let on_air = self.is_on_air(ctx);
        if on_air {
            self.latest_cover = Some(url.to_string());
        }
        on_air
    }
}

/// Allocates a fresh monotonic radio stream id.
pub fn next_stream_id() -> u64 {
    static NEXT_STREAM_ID: AtomicU64 = AtomicU64::new(1);
    NEXT_STREAM_ID.fetch_add(1, Ordering::Relaxed)
}

#[cfg(test)]
#[path = "radio_covers_test.rs"]
mod tests;
