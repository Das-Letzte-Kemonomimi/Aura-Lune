//! Keeps the cover shown on Discord in step with the library.

use super::*;
use crate::commands::playback::{cover_key, parse_discord_metadata_keys};

fn push_discord_track_cover(state: &AppState, art_url: Option<String>) {
    let Some(discord) = &state.integrations.discord_rpc else {
        return;
    };
    let dur = state.engine.duration().map_or(0, |d| d.as_millis() as u64);
    let pos = state.engine.position().map_or(0, |p| p.as_millis() as u64);
    let Some(item) = state.engine.with_queue(|q| q.current_item().cloned()) else {
        return;
    };
    // Named as the track is, not as the album: its artist may differ from the album artist.
    let album = item.album.unwrap_or_default();
    let keys = parse_discord_metadata_keys(&item.title, &item.artist, &album);
    discord.update_track(desktop_integration::DiscordTrackInfo {
        title: keys.effective_title,
        artist: keys.effective_artist,
        album,
        duration_ms: dur,
        art_url,
    });
    discord.update_playback_status(state.engine.state(), pos, dur);
}

/// Shows `url` on Discord if the library song `track_id` is the current one.
pub(crate) fn show_song_cover_on_discord(state: &AppState, track_id: i64, url: &str) {
    let current = state
        .engine
        .with_queue(|q| q.current_item().and_then(|item| item.track_id));
    if current == Some(track_id) {
        push_discord_track_cover(state, Some(url.to_string()));
    }
}

fn is_current_discord_album(
    state: &AppState,
    album_id: Option<i64>,
    artist: &str,
    album: &str,
) -> bool {
    let Some(item) = state.engine.with_queue(|q| q.current_item().cloned()) else {
        return false;
    };
    let item_album = item.album.as_deref().unwrap_or_default().trim();
    let album_matches = !album.trim().is_empty() && item_album.eq_ignore_ascii_case(album.trim());
    let artist_matches =
        artist.trim().is_empty() || item.artist.trim().eq_ignore_ascii_case(artist.trim());
    if album_matches && artist_matches {
        return true;
    }
    // The album artist differs from the track artist: ask what the track was cached for.
    let keys = parse_discord_metadata_keys(&item.title, &item.artist, item_album);
    let cache = state.integrations.discord_covers.read_safe();
    album_id.is_some_and(|id| {
        cache.key_belongs_to_album(&keys.cache_key, id)
            || cache.key_belongs_to_album(&keys.song_key(), id)
    })
}

/// Forgets the cached cover of an album and keeps `url` instead, if given. Shows it, or none, when
/// the album is the current one.
pub fn replace_discord_cover(
    state: &AppState,
    album_id: Option<i64>,
    artist: &str,
    album: &str,
    url: Option<&str>,
) {
    let cache_key = cover_key(artist, album);
    // Asked before the old entries, which tell whose album is playing, are dropped.
    let is_current = is_current_discord_album(state, album_id, artist, album);
    {
        let mut cache = state.integrations.discord_covers.write_safe();
        cache.remove_album_and_key(album_id, &cache_key);
        if let Some(url) = url {
            cache.insert_album_and_key(album_id, &cache_key, url);
        }
    }
    if is_current {
        push_discord_track_cover(state, url.map(str::to_string));
    }
}
