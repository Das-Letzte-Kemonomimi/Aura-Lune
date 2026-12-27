//! Internet radio stream loading and custom station cover uploads.

use super::super::error::CommandError;
use crate::AppState;
use audio_engine::sync::LockExt;
use domain::queue::QueueItem;
use std::fs;
use tauri::{Manager, State};
use tracing::info;

pub(crate) fn validate_radio_stream_url(url: &str) -> Result<String, CommandError> {
    let trimmed = url.trim();
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        Ok(trimmed.to_string())
    } else {
        Err(CommandError::validation(
            "Radio stream URL must start with http:// or https://",
        ))
    }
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
    let clean_url = validate_radio_stream_url(&url)?;
    info!(
        "Tauri command: load_radio_stream('{}', '{}', id={:?})",
        station_name,
        domain::redact::redact_urls(&clean_url),
        station_id
    );

    let clean_cover_url = default_cover_url
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty());
    let clean_discord_url = default_discord_cover_url
        .map(|u| u.trim().to_string())
        .filter(|u| u.starts_with("https://") || u.starts_with("http://"));

    let engine = state.engine.clone();
    let state_bg = state.inner().clone();
    let stream_url = clean_url.clone();

    let loaded = super::transport::LOAD_ORDER
        .run(
            async move { Ok(clean_url) },
            move |source: String, still_latest| Ok(engine.load_uri_if(&source, still_latest)?),
            async {},
            move |()| {
                let ctx = super::ActiveRadioContext {
                    stream_id: super::next_stream_id(),
                    tag_seq: 0,
                    station_id: station_id.unwrap_or_default().trim().to_string(),
                    station_name: station_name.clone(),
                    stream_url: stream_url.clone(),
                    default_cover_url: clean_cover_url,
                    default_discord_cover_url: clean_discord_url,
                };

                *state_bg.radio.lock_safe() = super::RadioRuntimeState {
                    active: Some(ctx.clone()),
                    latest_tag: None,
                    latest_cover: None,
                };

                let queue_item = QueueItem {
                    id: crate::commands::queue::new_queue_item_id("radio"),
                    track_id: None,
                    uri: stream_url,
                    title: station_name.clone(),
                    artist: station_name,
                    album: Some("Internet Radio".to_string()),
                    duration_ms: 0,
                };

                state_bg.engine.set_active_item(queue_item);
                crate::commands::queue::persist_queue_cursor(&state_bg);
                super::sync_initial_station_and_spawn_api(&state_bg, ctx);
                state_bg.session_saver.request_save();
            },
        )
        .await?;

    if !loaded {
        info!("Not starting radio stream, because another source was opened after it");
        return Ok(());
    }

    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        engine.play()?;
        Ok(())
    })
    .await??;
    Ok(())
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
