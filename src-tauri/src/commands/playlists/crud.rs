//! Creating, listing, changing and deleting playlists.

use super::*;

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
pub async fn save_queue_as_playlist(
    name: String,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    info!("Tauri command: save_queue_as_playlist('{}')", name);
    // In turn: a track added just before is saved too.
    let entries: Vec<Result<i64, String>> = state
        .run_in_order(|state| {
            state.engine.with_queue(|q| {
                q.items
                    .iter()
                    .map(|item| item.track_id.ok_or_else(|| item.uri.clone()))
                    .collect()
            })
        })
        .await?;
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
