//! The tracks of a playlist.

use super::*;
use crate::media_protocol::{
    is_valid_playlist_cover_filename, playlist_cover_url, track_cover_url, track_cover_version,
};

pub(super) fn map_playlist_media_urls(covers: &CoverVersions, mut pl: Playlist) -> Playlist {
    let own_covers = pl.cover_tracks.drain(..).chain(std::iter::repeat(None));
    (pl.cover_album_ids, pl.cover_urls) = pl
        .cover_album_ids
        .into_iter()
        .zip(pl.cover_urls)
        .zip(own_covers)
        .filter_map(|((album_id, cover_path), own_cover)| {
            let url = match own_cover {
                Some(song) => track_cover_url(
                    song.track_id,
                    &track_cover_version(song.modified_time, song.file_size),
                ),
                None => covers.url_opt(album_id, Some(&cover_path))?,
            };
            Some((album_id, url))
        })
        .unzip();
    pl.custom_cover_url = pl
        .custom_cover_url
        .filter(|name| is_valid_playlist_cover_filename(name))
        .map(|name| playlist_cover_url(&name));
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
    Ok(state
        .db
        .add_track_to_playlist(playlist_id, track_id)
        .await?)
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
    Ok(state
        .db
        .add_tracks_to_playlist(playlist_id, &track_ids)
        .await?)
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
    Ok(state
        .db
        .remove_track_from_playlist(playlist_id, entry_index, track_id)
        .await?)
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
    Ok(state
        .db
        .remove_tracks_from_playlist(playlist_id, &entry_indices)
        .await?)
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
    Ok(state
        .db
        .replace_playlist_tracks(playlist_id, &track_ids)
        .await?)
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
    Ok(state
        .db
        .insert_track_into_playlist(playlist_id, entry_index, track_id)
        .await?)
}

#[tauri::command]
pub async fn get_playlist_tracks(
    playlist_id: i64,
    state: State<'_, AppState>,
) -> Result<Vec<TrackRecord>, CommandError> {
    Ok(state.db.get_playlist_tracks(playlist_id).await?)
}

#[cfg(test)]
#[path = "tracks_test.rs"]
mod tests;
