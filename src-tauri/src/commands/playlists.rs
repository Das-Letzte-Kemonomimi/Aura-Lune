use super::error::CommandError;
use crate::AppState;
use crate::media_protocol::CoverVersions;
use domain::{CueSheet, ImportM3uResult, M3uEntry, M3uPlaylist, Playlist};
use serde::{Deserialize, Serialize};
use storage::{Database, TrackRecord};
use tauri::{Manager, State};
use tracing::info;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistExportDto {
    pub name: String,
    pub track_paths: Vec<String>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub pinned: bool,
}

fn map_playlist_media_urls(covers: &CoverVersions, mut pl: Playlist) -> Playlist {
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

async fn cleanup_unused_playlist_cover(
    db: &Database,
    app: &tauri::AppHandle,
    old_cover: Option<String>,
) {
    let Some(file_name) = old_cover else {
        return;
    };
    if !crate::media_protocol::is_valid_playlist_cover_filename(&file_name) {
        return;
    }
    if db
        .count_playlists_using_cover(&file_name)
        .await
        .unwrap_or(1)
        > 0
    {
        return;
    }
    let Ok(data_dir) = app.path().app_data_dir() else {
        return;
    };
    let path = crate::media_protocol::playlist_covers_dir(&data_dir).join(&file_name);
    let _ = tokio::task::spawn_blocking(move || {
        let _ = std::fs::remove_file(path);
    })
    .await;
}

#[tauri::command]
pub fn parse_cue_sheet_content(cue_content: String) -> Result<CueSheet, CommandError> {
    CueSheet::parse(&cue_content).map_err(CommandError::from)
}

#[tauri::command]
pub async fn save_queue_as_playlist(
    name: String,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    info!("Tauri command: save_queue_as_playlist('{}')", name);
    let entries: Vec<Result<i64, String>> = state.engine.with_queue(|q| {
        q.items
            .iter()
            .map(|item| item.track_id.ok_or_else(|| item.uri.clone()))
            .collect()
    });
    if entries.is_empty() {
        return Err(CommandError::validation("The playback queue is empty"));
    }

    let unresolved_uris: Vec<String> = entries
        .iter()
        .filter_map(|e| e.as_ref().err().cloned())
        .collect();
    let resolved_map = if unresolved_uris.is_empty() {
        std::collections::HashMap::new()
    } else {
        state
            .db
            .get_tracks_with_album_by_paths(&unresolved_uris)
            .await
            .map_err(|e| CommandError::from(e).context("Failed to resolve queue tracks"))?
    };

    let track_ids: Vec<i64> = entries
        .into_iter()
        .filter_map(|entry| match entry {
            Ok(tid) => Some(tid),
            Err(uri) => resolved_map.get(&uri).map(|(t, _)| t.id),
        })
        .collect();

    let pl_id = state.db.create_playlist(&name).await?;
    if let Err(e) = state.db.add_tracks_to_playlist(pl_id, &track_ids).await {
        let _ = state.db.delete_playlist(pl_id).await;
        return Err(CommandError::from(e).context("Failed to save queue tracks to the playlist"));
    }
    Ok(pl_id)
}

/// Creates a playlist holding the given library tracks, in order.
#[tauri::command]
pub async fn create_playlist_from_tracks(
    name: String,
    track_ids: Vec<i64>,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    let name = name.trim();
    if name.is_empty() || track_ids.is_empty() {
        return Err(CommandError::validation(
            "A playlist needs a name and at least one track",
        ));
    }
    let playlist_id = state.db.create_playlist(name).await?;
    if let Err(e) = state
        .db
        .add_tracks_to_playlist(playlist_id, &track_ids)
        .await
    {
        let _ = state.db.delete_playlist(playlist_id).await;
        return Err(CommandError::from(e).context("Failed to add the tracks to the playlist"));
    }
    Ok(playlist_id)
}

#[tauri::command]
pub async fn create_playlist(
    name: String,
    description: Option<String>,
    pinned: Option<bool>,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    info!("Tauri command: create_playlist('{}')", name);
    state
        .db
        .create_playlist_with_details(
            &name,
            description.as_deref().unwrap_or(""),
            pinned.unwrap_or(false),
        )
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn update_playlist_details(
    playlist_id: i64,
    name: String,
    description: String,
    pinned: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!(
        "Tauri command: update_playlist_details({}, '{}', pinned={})",
        playlist_id, name, pinned
    );
    state
        .db
        .update_playlist_details(playlist_id, &name, &description, pinned)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn set_playlist_pinned(
    playlist_id: i64,
    pinned: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!(
        "Tauri command: set_playlist_pinned({}, pinned={})",
        playlist_id, pinned
    );
    state
        .db
        .set_playlist_pinned(playlist_id, pinned)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn delete_playlist(
    playlist_id: i64,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: delete_playlist({})", playlist_id);
    let old_cover = state.db.get_playlist_cover_path(playlist_id).await?;
    state.db.delete_playlist(playlist_id).await?;
    cleanup_unused_playlist_cover(&state.db, &app, old_cover).await;
    Ok(())
}

#[tauri::command]
pub async fn list_playlists(state: State<'_, AppState>) -> Result<Vec<Playlist>, CommandError> {
    let playlists = state.db.list_playlists().await?;
    Ok(playlists
        .into_iter()
        .map(|playlist| map_playlist_media_urls(&state.cover_versions, playlist))
        .collect())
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

#[tauri::command]
pub async fn duplicate_playlist(
    playlist_id: i64,
    new_name: String,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    info!(
        "Tauri command: duplicate_playlist(playlist: {}, '{}')",
        playlist_id, new_name
    );
    state
        .db
        .duplicate_playlist(playlist_id, &new_name)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn set_playlist_cover(
    playlist_id: i64,
    file_path: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        return Err(CommandError::validation("No cover image file selected"));
    }
    let data_dir = app.path().app_data_dir()?;
    let src = std::path::PathBuf::from(trimmed);
    let (file_name, url) = tokio::task::spawn_blocking(move || {
        crate::commands::themes::store_playlist_cover_file(&data_dir, &src)
    })
    .await??;

    let prev_cover = match state
        .db
        .set_playlist_cover_path(playlist_id, Some(&file_name))
        .await
    {
        Ok(prev) => prev,
        Err(e) => {
            cleanup_unused_playlist_cover(&state.db, &app, Some(file_name)).await;
            return Err(CommandError::from(e));
        }
    };
    if prev_cover.as_deref() != Some(file_name.as_str()) {
        cleanup_unused_playlist_cover(&state.db, &app, prev_cover).await;
    }
    Ok(url)
}

#[tauri::command]
pub async fn clear_playlist_cover(
    playlist_id: i64,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: clear_playlist_cover({})", playlist_id);
    let prev_cover = state.db.set_playlist_cover_path(playlist_id, None).await?;
    cleanup_unused_playlist_cover(&state.db, &app, prev_cover).await;
    Ok(())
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
    let export_path = super::paths::ensure_writable_async(export_path).await?;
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
    let resolved = super::paths::ensure_readable_async(&file_path, &["m3u", "m3u8"]).await?;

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
