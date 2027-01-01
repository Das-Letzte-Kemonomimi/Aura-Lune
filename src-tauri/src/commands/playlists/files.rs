//! Playlist and cue sheet files.

use super::crud::create_playlist_with_tracks;
use super::*;
use crate::commands::paths::{ensure_readable_async, ensure_writable_async};
use crate::fs_util::write_atomic_async;
use std::path::Path;

#[tauri::command]
pub fn parse_cue_sheet_content(cue_content: String) -> Result<CueSheet, CommandError> {
    Ok(CueSheet::parse(&cue_content)?)
}

#[tauri::command]
pub async fn export_playlist_m3u8(
    playlist_id: i64,
    export_path: String,
    use_relative_paths: bool,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    info!(
        "Tauri command: export_playlist_m3u8(playlist_id: {}, export_path: '{}', relative: {})",
        playlist_id, export_path, use_relative_paths
    );
    let export_path = ensure_writable_async(export_path).await?;
    let tracks = state
        .db
        .get_playlist_tracks(playlist_id)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to fetch the playlist tracks"))?;

    let playlist_name = state
        .db
        .get_playlist_name(playlist_id)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to fetch the playlist name"))?
        .unwrap_or_else(|| format!("Playlist_{playlist_id}"));

    let entries: Vec<M3uEntry> = tracks
        .into_iter()
        .map(|t| M3uEntry {
            path_or_uri: t.path,
            title: Some(t.title),
            artist: Some(t.artist),
            duration_seconds: Some(t.duration_ms / 1000),
        })
        .collect();

    let relative_to = export_path.parent().filter(|_| use_relative_paths);
    let content = M3uPlaylist::export_to_m3u8(&playlist_name, &entries, relative_to);

    write_atomic_async(export_path, content)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to write the M3U8 file"))?;

    Ok(format!(
        "Exported playlist '{}' ({} tracks)",
        playlist_name,
        entries.len()
    ))
}

#[tauri::command]
pub async fn import_playlist_m3u8(
    file_path: String,
    state: State<'_, AppState>,
) -> Result<ImportM3uResult, CommandError> {
    info!("Tauri command: import_playlist_m3u8('{file_path}')");
    let resolved = ensure_readable_async(&file_path, &["m3u", "m3u8"]).await?;
    let content = tokio::fs::read_to_string(&resolved)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to read the M3U/M3U8 file"))?;

    // Relative entries are relative to the real playlist file, so a symlinked `.m3u` resolves them
    // against its target's folder. The name stays the one the user picked.
    let name = Path::new(&file_path)
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("Imported Playlist");
    let m3u = M3uPlaylist::parse(&content, name, resolved.parent())?;
    let total_entries = m3u.entries.len();

    let addresses: Vec<String> = m3u.entries.into_iter().map(|e| e.path_or_uri).collect();
    let known = state
        .db
        .find_track_ids_by_paths_or_uris(&addresses)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to match imported playlist tracks"))?;
    let matched: Vec<i64> = addresses
        .iter()
        .filter_map(|address| known.get(address).copied())
        .collect();
    let (playlist_id, matched_tracks) =
        create_playlist_with_tracks(&state.db, &m3u.name, &matched).await?;

    Ok(ImportM3uResult {
        playlist_id,
        playlist_name: m3u.name,
        total_entries,
        matched_tracks,
        missing_tracks: addresses
            .into_iter()
            .filter(|address| !known.contains_key(address))
            .collect(),
    })
}
