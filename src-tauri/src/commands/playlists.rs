use super::error::CommandError;
use crate::AppState;
use domain::queue::QueueItem;
use domain::{CueSheet, ImportM3uResult, M3uEntry, M3uPlaylist, Playlist};
use serde::{Deserialize, Serialize};
use std::fs;
use storage::TrackRecord;
use tauri::{Manager, State};
use tracing::{error, info};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistExportDto {
    pub name: String,
    pub track_paths: Vec<String>,
}

#[tauri::command]
pub fn parse_cue_sheet_content(cue_content: String) -> Result<CueSheet, CommandError> {
    CueSheet::parse(&cue_content).map_err(CommandError::from)
}

#[tauri::command]
pub async fn load_radio_stream(
    url: String,
    station_name: String,
    station_id: Option<String>,
    default_cover_url: Option<String>,
    default_discord_cover_url: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        info!(
            "Tauri command: load_radio_stream('{}', '{}', id={:?})",
            station_name, url, station_id
        );
        state.engine.load_uri(&url)?;

        let clean_cover_url = default_cover_url
            .map(|u| u.trim().to_string())
            .filter(|u| !u.is_empty());
        let clean_discord_url = default_discord_cover_url
            .map(|u| u.trim().to_string())
            .filter(|u| u.starts_with("https://") || u.starts_with("http://"));

        let ctx = crate::commands::playback::ActiveRadioContext {
            stream_id: crate::commands::playback::next_stream_id(),
            tag_seq: 0,
            station_id: station_id.unwrap_or_default().trim().to_string(),
            station_name: station_name.clone(),
            stream_url: url.clone(),
            default_cover_url: clean_cover_url,
            default_discord_cover_url: clean_discord_url,
        };

        if let Ok(mut active) = state.active_radio.lock() {
            *active = Some(ctx.clone());
        }
        if let Ok(mut t) = state.latest_live_stream_tag.lock() {
            *t = None;
        }
        if let Ok(mut c) = state.latest_live_stream_cover.lock() {
            *c = None;
        }

        let queue_item = QueueItem {
            id: format!(
                "radio-{}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis()
            ),
            track_id: None,
            uri: url.clone(),
            title: station_name.clone(),
            artist: station_name.clone(),
            album: Some("Internet Radio".to_string()),
            duration_ms: 0,
        };

        state.engine.set_active_item(queue_item);
        crate::commands::queue::persist_queue_cursor(&state);
        state.engine.play()?;
        crate::commands::playback::sync_initial_station_and_spawn_api(&state, ctx);
        Ok(())
    })
    .await?
}

/// Validates and stores a custom radio cover image in `app_data/radio-covers/{sha256}.{ext}`.
#[tauri::command]
pub async fn upload_radio_cover(
    file_path: String,
    app: tauri::AppHandle,
) -> Result<String, CommandError> {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        return Err(CommandError::validation("No cover image file selected"));
    }
    let data_dir = app.path().app_data_dir()?;
    let src = std::path::PathBuf::from(trimmed);
    tokio::task::spawn_blocking(move || {
        crate::commands::themes::store_radio_cover_file(&data_dir, &src)
    })
    .await?
}

/// Deletes an unused content-addressed custom radio cover referenced by `auralune-media://localhost/radio-cover/...`.
#[tauri::command]
pub async fn delete_radio_cover(
    cover_url: String,
    app: tauri::AppHandle,
) -> Result<(), CommandError> {
    let Some(crate::media_protocol::MediaRoute::RadioCover { file_name }) =
        crate::media_protocol::parse_media_route(&cover_url)
    else {
        return Ok(());
    };
    let data_dir = app.path().app_data_dir()?;
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        let path = crate::media_protocol::radio_covers_dir(&data_dir).join(&file_name);
        match fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(CommandError::from(e).context("Failed to remove custom radio cover")),
        }
    })
    .await?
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

    let pl_id = state.db.create_playlist(&name).await?;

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
            .unwrap_or_default()
    };

    let track_ids: Vec<i64> = entries
        .into_iter()
        .filter_map(|entry| match entry {
            Ok(tid) => Some(tid),
            Err(uri) => resolved_map.get(&uri).map(|(t, _)| t.id),
        })
        .collect();
    if let Err(e) = state.db.add_tracks_to_playlist(pl_id, &track_ids).await {
        error!("Failed to save queue tracks to playlist {}: {}", pl_id, e);
    }
    Ok(pl_id)
}

#[tauri::command]
pub async fn create_playlist(
    name: String,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    info!("Tauri command: create_playlist('{}')", name);
    state
        .db
        .create_playlist(&name)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn delete_playlist(
    playlist_id: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: delete_playlist({})", playlist_id);
    state
        .db
        .delete_playlist(playlist_id)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn list_playlists(state: State<'_, AppState>) -> Result<Vec<Playlist>, CommandError> {
    state.db.list_playlists().await.map_err(CommandError::from)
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
pub async fn remove_track_from_playlist(
    playlist_id: i64,
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!(
        "Tauri command: remove_track_from_playlist(playlist: {}, track: {})",
        playlist_id, track_id
    );
    state
        .db
        .remove_track_from_playlist(playlist_id, track_id)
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
    let export_path = super::paths::ensure_writable(std::path::Path::new(&export_path))?;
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
        .unwrap_or_else(|| format!("Playlist_{}", playlist_id));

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

    fs::write(&export_path, content)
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
    let resolved =
        super::paths::ensure_readable(std::path::Path::new(&file_path), &["m3u", "m3u8"])?;

    let content = fs::read_to_string(&resolved)
        .map_err(|e| CommandError::from(e).context("Failed to read the M3U/M3U8 file"))?;

    let path_obj = std::path::Path::new(&file_path);
    let base_dir = path_obj.parent();

    let fallback_name = path_obj
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Imported Playlist");

    let playlist_name = custom_name
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| fallback_name.to_string());

    let m3u = M3uPlaylist::parse(&content, &playlist_name, base_dir)?;

    let playlist_id = state.db.create_playlist(&m3u.name).await.map_err(|e| {
        CommandError::from(e).context("Failed to create the playlist in the database")
    })?;

    let lookup_keys: Vec<String> = m3u.entries.iter().map(|e| e.path_or_uri.clone()).collect();
    let matched_map = state
        .db
        .find_track_ids_by_paths_or_uris(&lookup_keys)
        .await
        .unwrap_or_default();

    let mut matched_ids = Vec::with_capacity(m3u.entries.len());
    let mut missing_tracks = Vec::new();
    for entry in &m3u.entries {
        if let Some(&tid) = matched_map.get(&entry.path_or_uri) {
            matched_ids.push(tid);
        } else {
            missing_tracks.push(entry.path_or_uri.clone());
        }
    }

    let matched_tracks = match state
        .db
        .add_tracks_to_playlist(playlist_id, &matched_ids)
        .await
    {
        Ok(n) => n,
        Err(e) => {
            error!("Failed to add tracks to playlist {}: {}", playlist_id, e);
            0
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
