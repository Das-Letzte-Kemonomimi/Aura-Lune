//! Public cover addresses for Discord, looked up once per album.

mod cache;
mod search;
mod youtube;

use super::*;
use crate::single_flight::SingleFlightLocks;
pub use cache::DiscordCoverCache;
use cache::album_cache_key;
use desktop_integration::{DiscordRpcController, DiscordTrackInfo};
pub(crate) use search::remember_song_cover;
use search::{CoverSearch, CoverSources, find_discord_cover};
use std::collections::{HashMap, VecDeque};
use std::sync::{LazyLock, RwLock};
use std::time::{Duration, Instant};
use tracing::warn;
use youtube::YoutubeSong;

/// Where the playing song comes from.
pub(super) struct SongSource {
    pub(super) track_id: Option<i64>,
    /// Its address in the queue.
    pub(super) uri: Option<String>,
}

/// The cached cover of the album, or the one cached under the song's own names.
pub(super) fn lookup_discord_cached_art(
    state: &AppState,
    keys: &ParsedMetadataKeys,
    album_id: Option<i64>,
) -> Option<String> {
    let cache = state.integrations.discord_covers.read_safe();
    let album_key = album_cache_key(album_id);
    // When the album is known, never fall back to a title-only entry: another album may hold a
    // song of that name.
    let title_key = album_key
        .is_none()
        .then(|| cover_key(&keys.effective_artist, &keys.effective_title));
    [
        album_key.as_ref(),
        Some(&keys.cache_key),
        title_key.as_ref(),
    ]
    .into_iter()
    .flatten()
    .find_map(|key| cache.get(key))
    .map(str::to_string)
}

/// Shows a song on Discord. Without a cover it looks one up in the background.
pub(super) fn show_song(
    state: &AppState,
    discord: &Arc<DiscordRpcController>,
    keys: ParsedMetadataKeys,
    album: String,
    duration_ms: u64,
    art_url: Option<String>,
    source: SongSource,
) {
    let shown = DiscordTrackInfo {
        title: keys.effective_title.clone(),
        artist: keys.effective_artist.clone(),
        album,
        duration_ms,
        art_url,
    };
    let nothing_to_search = [&shown.artist, &shown.title, &shown.album]
        .iter()
        .all(|name| name.trim().is_empty());
    if shown.art_url.is_some() || nothing_to_search || !discord.get_status().enabled {
        discord.update_track(shown);
        return;
    }
    discord.update_track_awaiting_cover(shown.clone());

    let mut search = CoverSearch {
        title: keys.effective_title,
        artist: keys.effective_artist,
        album: if keys.is_generic_album {
            String::new()
        } else {
            shown.album.clone()
        },
        cache_key: keys.cache_key,
        track_id: source.track_id,
        duration_ms,
        is_youtube: false,
    };
    let discord = discord.clone();
    let state_bg = state.clone();
    state.rt.spawn(async move {
        let youtube = YoutubeSong::of(&state_bg, &source).await;
        search.is_youtube = youtube.is_some();
        // A stream of YouTube Music comes with the cover of its release.
        if source.track_id.is_none()
            && let Some(art) = youtube.as_ref().and_then(|song| song.square_art.clone())
        {
            discord.resolve_cover(shown, Some(art));
            return;
        }
        let sources = CoverSources {
            db: &state_bg.db,
            stores: &state_bg.cover_archive,
            mb: Some(&state_bg.mb),
            cache: &state_bg.integrations.discord_covers,
        };
        // The picture of the video is not saved, so that a cover found later replaces it.
        let art_url = find_discord_cover(sources, &search)
            .await
            .or_else(|| youtube.map(YoutubeSong::into_picture));
        discord.resolve_cover(shown, art_url);
    });
}

#[cfg(test)]
#[path = "discord_covers_test.rs"]
mod tests;
