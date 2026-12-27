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

pub(super) fn lookup_discord_cached_art(
    state: &AppState,
    keys: &ParsedMetadataKeys,
    album_id: Option<i64>,
    cache_key: &str,
) -> Option<String> {
    let cache = state.integrations.discord_covers.read_safe();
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
}

/// Sends a track that has no cover yet and looks one up in the background.
pub(super) fn show_with_cover_search(
    state: &AppState,
    discord: &Arc<DiscordRpcController>,
    shown: DiscordTrackInfo,
    keys: ParsedMetadataKeys,
    source: SongSource,
) {
    let nothing_to_search = keys.effective_artist.trim().is_empty()
        && keys.effective_title.trim().is_empty()
        && shown.album.trim().is_empty();
    if nothing_to_search || !discord.get_status().enabled {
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
        duration_ms: shown.duration_ms,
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
