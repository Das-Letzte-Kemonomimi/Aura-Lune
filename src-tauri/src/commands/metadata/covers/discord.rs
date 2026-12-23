//! Keeps the cover shown on Discord in step with the library.

use super::*;

fn push_discord_track_cover(state: &AppState, artist: &str, album: &str, art_url: Option<String>) {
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
    let current_title = state
        .engine
        .with_queue(|q| q.current_item().map(|i| i.title.clone()))
        .unwrap_or_default();
    discord.update_track(desktop_integration::DiscordTrackInfo {
        title: current_title,
        artist: artist.to_string(),
        album: album.to_string(),
        duration_ms: dur,
        art_url,
    });
    discord.update_playback_status(state.engine.state(), pos, dur);
}

fn is_current_discord_album(state: &AppState, artist: &str, album: &str) -> bool {
    state.engine.with_queue(|q| {
        let Some(item) = q.current_item() else {
            return false;
        };
        let item_album = item.album.as_deref().unwrap_or_default().trim();
        let item_artist = item.artist.trim();
        let album_matches =
            !album.trim().is_empty() && item_album.eq_ignore_ascii_case(album.trim());
        let artist_matches =
            artist.trim().is_empty() || item_artist.eq_ignore_ascii_case(artist.trim());
        album_matches && artist_matches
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
        state
            .integrations
            .discord_covers
            .write_safe()
            .insert_album_and_key(album_id, &cache_key, cover_url_or_data);
        if is_current_discord_album(state, art, alb) {
            push_discord_track_cover(state, art, alb, Some(cover_url_or_data.to_string()));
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
    state
        .integrations
        .discord_covers
        .write_safe()
        .remove_album_and_key(album_id, &cache_key);
    if is_current_discord_album(state, art, alb) {
        push_discord_track_cover(state, art, alb, None);
    }
}
