//! Keeps the cover shown on Discord in step with the library.

use super::*;
use crate::commands::playback::parse_discord_metadata_keys;

fn push_discord_track_cover(state: &AppState, art_url: Option<String>) {
    let Some(discord) = &state.integrations.discord_rpc else {
        return;
    };
    let dur = state
        .engine
        .duration()
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let pos = state
        .engine
        .position()
        .map(|p| p.as_millis() as u64)
        .unwrap_or(0);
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

/// Updates Discord RPC and cover cache when a cover is applied.
pub fn sync_cover_to_discord_cache(
    state: &AppState,
    album_id: Option<i64>,
    artist: Option<&str>,
    album_title: Option<&str>,
    cover_url_or_data: &str,
) {
    let (Some(art), Some(alb)) = (artist, album_title) else {
        return;
    };

    let cache_key = format!(
        "{}---{}",
        art.trim().to_lowercase(),
        alb.trim().to_lowercase()
    );

    if cover_url_or_data.starts_with("http://") || cover_url_or_data.starts_with("https://") {
        // Asked before the old entries, which tell whose album is playing, are dropped.
        let is_current = is_current_discord_album(state, album_id, art, alb);
        {
            let mut cache = state.integrations.discord_covers.write_safe();
            cache.remove_album_and_key(album_id, &cache_key);
            cache.insert_album_and_key(album_id, &cache_key, cover_url_or_data);
        }
        if is_current {
            push_discord_track_cover(state, Some(cover_url_or_data.to_string()));
        }
    }
}

pub(super) fn clear_discord_cover_cache(
    state: &AppState,
    album_id: Option<i64>,
    artist: Option<&str>,
    album_title: Option<&str>,
) {
    let (Some(art), Some(alb)) = (artist, album_title) else {
        return;
    };
    let cache_key = format!(
        "{}---{}",
        art.trim().to_lowercase(),
        alb.trim().to_lowercase()
    );
    let is_current = is_current_discord_album(state, album_id, art, alb);
    state
        .integrations
        .discord_covers
        .write_safe()
        .remove_album_and_key(album_id, &cache_key);
    if is_current {
        push_discord_track_cover(state, None);
    }
}
