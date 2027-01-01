//! Creating, listing, changing and deleting playlists.

use super::*;
use crate::media_protocol::{is_valid_playlist_cover_filename, playlist_covers_dir};

/// Deletes the file of a playlist cover that no playlist uses any more.
async fn cleanup_unused_playlist_cover(
    db: &Database,
    app: &tauri::AppHandle,
    old_cover: Option<String>,
) {
    let Some(file_name) = old_cover.filter(|name| is_valid_playlist_cover_filename(name)) else {
        return;
    };
    if let Ok(0) = db.count_playlists_using_cover(&file_name).await
        && let Ok(data_dir) = app.path().app_data_dir()
    {
        let _ = tokio::fs::remove_file(playlist_covers_dir(&data_dir).join(&file_name)).await;
    }
}

/// Creates a playlist with tracks, or none at all when they cannot be added. Returns its id and how
/// many tracks it holds.
pub(super) async fn create_playlist_with_tracks(
    db: &Database,
    name: &str,
    track_ids: &[i64],
) -> Result<(i64, usize), CommandError> {
    let id = db
        .create_playlist(name)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to create the playlist"))?;
    match db.add_tracks_to_playlist(id, track_ids).await {
        Ok(added) => Ok((id, added)),
        Err(e) => {
            let _ = db.delete_playlist(id).await;
            Err(CommandError::from(e).context("Failed to add the tracks to the playlist"))
        }
    }
}

#[tauri::command]
pub async fn save_queue_as_playlist(
    name: String,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    info!("Tauri command: save_queue_as_playlist('{name}')");
    // In turn: a track added just before is saved too.
    let entries: Vec<(Option<i64>, String)> = state
        .run_in_order(|state| {
            state.engine.with_queue(|q| {
                let items = q.items.iter();
                items
                    .map(|item| (item.track_id, item.uri.clone()))
                    .collect()
            })
        })
        .await?;
    if entries.is_empty() {
        return Err(CommandError::validation("The playback queue is empty"));
    }

    let unresolved: Vec<String> = entries
        .iter()
        .filter(|(track_id, _)| track_id.is_none())
        .map(|(_, uri)| uri.clone())
        .collect();
    let resolved = state
        .db
        .get_tracks_with_album_by_paths(&unresolved)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to resolve queue tracks"))?;
    let track_ids: Vec<i64> = entries
        .into_iter()
        .filter_map(|(track_id, uri)| {
            track_id.or_else(|| resolved.get(&uri).map(|(track, _)| track.id))
        })
        .collect();
    let (id, _) = create_playlist_with_tracks(&state.db, &name, &track_ids).await?;
    Ok(id)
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
    let (id, _) = create_playlist_with_tracks(&state.db, name, &track_ids).await?;
    Ok(id)
}

#[tauri::command]
pub async fn create_playlist(
    name: String,
    description: Option<String>,
    pinned: Option<bool>,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    info!("Tauri command: create_playlist('{}')", name);
    Ok(state
        .db
        .create_playlist_with_details(
            &name,
            description.as_deref().unwrap_or(""),
            pinned.unwrap_or(false),
        )
        .await?)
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
    Ok(state
        .db
        .update_playlist_details(playlist_id, &name, &description, pinned)
        .await?)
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
    Ok(state.db.set_playlist_pinned(playlist_id, pinned).await?)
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
    Ok(state.db.duplicate_playlist(playlist_id, &new_name).await?)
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
