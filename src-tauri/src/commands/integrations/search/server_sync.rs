//! Changes to a self-hosted server: favorites, ratings and playlist edits.

use super::super::super::error::CommandError;
use super::current_registry;
use crate::AppState;
use providers::{MusicProvider, ServerPlaylist, ServerSync, ServerTrackState};
use std::sync::Arc;
use tauri::State;

async fn provider(
    state: &AppState,
    provider_id: &str,
) -> Result<Arc<dyn MusicProvider>, CommandError> {
    Ok(current_registry(state).await.get(provider_id)?)
}

fn sync(provider: &Arc<dyn MusicProvider>) -> Result<&dyn ServerSync, CommandError> {
    provider.server_sync().ok_or_else(|| {
        CommandError::validation(format!(
            "{} does not accept changes",
            provider.display_name()
        ))
    })
}

#[tauri::command]
pub async fn server_track_state(
    provider_id: String,
    track_id: String,
    state: State<'_, AppState>,
) -> Result<ServerTrackState, CommandError> {
    let provider = provider(&state, &provider_id).await?;
    Ok(sync(&provider)?.track_state(&track_id).await?)
}

#[tauri::command]
pub async fn server_set_favorite(
    provider_id: String,
    track_id: String,
    favorite: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let provider = provider(&state, &provider_id).await?;
    Ok(sync(&provider)?.set_favorite(&track_id, favorite).await?)
}

#[tauri::command]
pub async fn server_set_rating(
    provider_id: String,
    track_id: String,
    rating: u8,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let provider = provider(&state, &provider_id).await?;
    Ok(sync(&provider)?.set_rating(&track_id, rating).await?)
}

#[tauri::command]
pub async fn server_playlists(
    provider_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<ServerPlaylist>, CommandError> {
    let provider = provider(&state, &provider_id).await?;
    Ok(sync(&provider)?.playlists().await?)
}

#[tauri::command]
pub async fn server_create_playlist(
    provider_id: String,
    name: String,
    track_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let provider = provider(&state, &provider_id).await?;
    Ok(sync(&provider)?.create_playlist(&name, &track_ids).await?)
}

#[tauri::command]
pub async fn server_add_to_playlist(
    provider_id: String,
    playlist_id: String,
    track_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let provider = provider(&state, &provider_id).await?;
    Ok(sync(&provider)?
        .add_to_playlist(&playlist_id, &track_ids)
        .await?)
}

#[tauri::command]
pub async fn server_remove_from_playlist(
    provider_id: String,
    playlist_id: String,
    index: usize,
    track_id: String,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let provider = provider(&state, &provider_id).await?;
    Ok(sync(&provider)?
        .remove_from_playlist(&playlist_id, index, &track_id)
        .await?)
}

#[tauri::command]
pub async fn server_rename_playlist(
    provider_id: String,
    playlist_id: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let provider = provider(&state, &provider_id).await?;
    Ok(sync(&provider)?
        .rename_playlist(&playlist_id, &name)
        .await?)
}

#[tauri::command]
pub async fn server_delete_playlist(
    provider_id: String,
    playlist_id: String,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let provider = provider(&state, &provider_id).await?;
    Ok(sync(&provider)?.delete_playlist(&playlist_id).await?)
}
