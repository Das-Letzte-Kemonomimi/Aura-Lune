//! Playlist and cue sheet files.

use super::*;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistExportDto {
    pub name: String,
    pub track_paths: Vec<String>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub pinned: bool,
}

#[tauri::command]
pub fn parse_cue_sheet_content(cue_content: String) -> Result<CueSheet, CommandError> {
    CueSheet::parse(&cue_content).map_err(CommandError::from)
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
    let export_path = super::super::paths::ensure_writable_async(export_path).await?;
    let tracks = state
        .db
        .get_playlist_tracks(playlist_id)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to fetch the playlist tracks"))?;

    let playlists = state
        .db
        .list_playlists()
        .await
        .map_err(|e| CommandError::from(e).context("Failed to fetch the playlist list"))?;

    let playlist_name = playlists
        .iter()
        .find(|p| p.id == playlist_id)
        .map(|p| p.name.clone())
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

    let export_dir = export_path.parent();
    let content =
        M3uPlaylist::export_to_m3u8(&playlist_name, &entries, export_dir, use_relative_paths);

    tokio::fs::write(&export_path, content)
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
    custom_name: Option<String>,
    state: State<'_, AppState>,
) -> Result<ImportM3uResult, CommandError> {
    info!("Tauri command: import_playlist_m3u8('{}')", file_path);
    let resolved = super::super::paths::ensure_readable_async(&file_path, &["m3u", "m3u8"]).await?;

    let content = tokio::fs::read_to_string(&resolved)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to read the M3U/M3U8 file"))?;

    // Relative entries are relative to the real playlist file, so a symlinked `.m3u` resolves them
    // against its target's folder. The name stays the one the user picked.
    let base_dir = resolved.parent();

    let fallback_name = std::path::Path::new(&file_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Imported Playlist");

    let playlist_name = custom_name
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| fallback_name.to_string());

    let m3u = M3uPlaylist::parse(&content, &playlist_name, base_dir)?;

    let lookup_keys: Vec<String> = m3u.entries.iter().map(|e| e.path_or_uri.clone()).collect();
    let matched_map = state
        .db
        .find_track_ids_by_paths_or_uris(&lookup_keys)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to match imported playlist tracks"))?;

    let mut matched_ids = Vec::with_capacity(m3u.entries.len());
    let mut missing_tracks = Vec::new();
    for entry in &m3u.entries {
        if let Some(&tid) = matched_map.get(&entry.path_or_uri) {
            matched_ids.push(tid);
        } else {
            missing_tracks.push(entry.path_or_uri.clone());
        }
    }

    let playlist_id = state.db.create_playlist(&m3u.name).await.map_err(|e| {
        CommandError::from(e).context("Failed to create the playlist in the database")
    })?;

    let matched_tracks = match state
        .db
        .add_tracks_to_playlist(playlist_id, &matched_ids)
        .await
    {
        Ok(n) => n,
        Err(e) => {
            let _ = state.db.delete_playlist(playlist_id).await;
            return Err(
                CommandError::from(e).context("Failed to add imported tracks to the playlist")
            );
        }
    };

    Ok(ImportM3uResult {
        playlist_id,
        playlist_name: m3u.name,
        total_entries: m3u.entries.len(),
        matched_tracks,
        missing_tracks,
    })
}
