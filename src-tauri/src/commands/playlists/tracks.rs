//! The tracks of a playlist.

use super::*;

pub(super) fn map_playlist_media_urls(covers: &CoverVersions, mut pl: Playlist) -> Playlist {
    let mut mapped_urls = Vec::with_capacity(pl.cover_urls.len());
    let mut mapped_album_ids = Vec::with_capacity(pl.cover_album_ids.len());
    for (album_id, raw_cover_path) in pl.cover_album_ids.into_iter().zip(pl.cover_urls) {
        if let Some(url) = covers.url_opt(album_id, Some(&raw_cover_path)) {
            mapped_album_ids.push(album_id);
            mapped_urls.push(url);
        }
    }
    pl.cover_album_ids = mapped_album_ids;
    pl.cover_urls = mapped_urls;
    pl.custom_cover_url = pl
        .custom_cover_url
        .filter(|name| crate::media_protocol::is_valid_playlist_cover_filename(name))
        .map(|name| crate::media_protocol::playlist_cover_url(&name));
    pl
}

#[tauri::command]
pub async fn add_track_to_playlist(
    playlist_id: i64,
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!(
        "Tauri command: add_track_to_playlist(playlist: {}, track: {})",
        playlist_id, track_id
    );
    state
        .db
        .add_track_to_playlist(playlist_id, track_id)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn add_tracks_to_playlist(
    playlist_id: i64,
    track_ids: Vec<i64>,
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    info!(
        "Tauri command: add_tracks_to_playlist(playlist: {}, count: {})",
        playlist_id,
        track_ids.len()
    );
    state
        .db
        .add_tracks_to_playlist(playlist_id, &track_ids)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn remove_track_from_playlist(
    playlist_id: i64,
    entry_index: usize,
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!(
        "Tauri command: remove_track_from_playlist(playlist: {}, entry: {}, track: {})",
        playlist_id, entry_index, track_id
    );
    state
        .db
        .remove_track_from_playlist(playlist_id, entry_index, track_id)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn remove_tracks_from_playlist(
    playlist_id: i64,
    entry_indices: Vec<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<(usize, i64)>, CommandError> {
    info!(
        "Tauri command: remove_tracks_from_playlist(playlist: {}, count: {})",
        playlist_id,
        entry_indices.len()
    );
    state
        .db
        .remove_tracks_from_playlist(playlist_id, &entry_indices)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn move_playlist_tracks(
    playlist_id: i64,
    from_indices: Vec<usize>,
    insert_slot: usize,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!(
        "Tauri command: move_playlist_tracks(playlist: {}, count: {}, slot: {})",
        playlist_id,
        from_indices.len(),
        insert_slot
    );
    state
        .db
        .move_playlist_tracks(playlist_id, &from_indices, insert_slot)
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn replace_playlist_tracks(
    playlist_id: i64,
    track_ids: Vec<i64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!(
        "Tauri command: replace_playlist_tracks(playlist: {}, count: {})",
        playlist_id,
        track_ids.len()
    );
    state
        .db
        .replace_playlist_tracks(playlist_id, &track_ids)
        .await
        .map_err(CommandError::from)
}

/// Puts a removed entry back at `entry_index` (undo for `remove_track_from_playlist`).
#[tauri::command]
pub async fn insert_track_into_playlist(
    playlist_id: i64,
    entry_index: usize,
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!(
        "Tauri command: insert_track_into_playlist(playlist: {}, entry: {}, track: {})",
        playlist_id, entry_index, track_id
    );
    state
        .db
        .insert_track_into_playlist(playlist_id, entry_index, track_id)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn get_playlist_tracks(
    playlist_id: i64,
    state: State<'_, AppState>,
) -> Result<Vec<TrackRecord>, CommandError> {
    state
        .db
        .get_playlist_tracks(playlist_id)
        .await
        .map_err(CommandError::from)
}
