//! Internet radio stream loading and custom station cover uploads.

use super::super::error::CommandError;
use crate::AppState;
use domain::queue::QueueItem;
use std::fs;
use tauri::{Manager, State};
use tracing::info;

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

        let ctx = super::ActiveRadioContext {
            stream_id: super::next_stream_id(),
            tag_seq: 0,
            station_id: station_id.unwrap_or_default().trim().to_string(),
            station_name: station_name.clone(),
            stream_url: url.clone(),
            default_cover_url: clean_cover_url,
            default_discord_cover_url: clean_discord_url,
        };

        if let Ok(mut radio) = state.radio.lock() {
            *radio = super::RadioRuntimeState {
                active: Some(ctx.clone()),
                latest_tag: None,
                latest_cover: None,
            };
        }

        let queue_item = QueueItem {
            id: crate::commands::queue::new_queue_item_id("radio"),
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
        super::sync_initial_station_and_spawn_api(&state, ctx);
        state.session_saver.request_save();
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
