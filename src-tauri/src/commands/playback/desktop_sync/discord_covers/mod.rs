//! Public cover addresses for Discord, looked up once per album.

mod cache;
mod search;

use super::*;
use crate::single_flight::SingleFlightLocks;
pub use cache::DiscordCoverCache;
use cache::album_cache_key;
use desktop_integration::{DiscordRpcController, DiscordTrackInfo};
use search::{CoverSearch, CoverSources, find_discord_cover};
use std::collections::{HashMap, VecDeque};
use std::sync::{LazyLock, RwLock};
use std::time::{Duration, Instant};
use tracing::warn;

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
    track_id: Option<i64>,
) {
    let nothing_to_search = keys.effective_artist.trim().is_empty()
        && keys.effective_title.trim().is_empty()
        && shown.album.trim().is_empty();
    let missed = state
        .integrations
        .discord_covers
        .write_safe()
        .recently_missed(&keys.song_key());
    if nothing_to_search || missed || !discord.get_status().enabled {
        discord.update_track(shown);
        return;
    }
    discord.update_track_awaiting_cover(shown.clone());

    let search = CoverSearch {
        title: keys.effective_title,
        artist: keys.effective_artist,
        album: if keys.is_generic_album {
            String::new()
        } else {
            shown.album.clone()
        },
        cache_key: keys.cache_key,
        track_id,
    };
    let discord = discord.clone();
    let state_bg = state.clone();
    state.rt.spawn(async move {
        let sources = CoverSources {
            db: &state_bg.db,
            stores: &state_bg.cover_archive,
            mb: Some(&state_bg.mb),
            cache: &state_bg.integrations.discord_covers,
        };
        let art_url = find_discord_cover(sources, &search).await;
        discord.resolve_cover(shown, art_url);
    });
}

#[cfg(test)]
#[path = "discord_covers_test.rs"]
mod tests;
