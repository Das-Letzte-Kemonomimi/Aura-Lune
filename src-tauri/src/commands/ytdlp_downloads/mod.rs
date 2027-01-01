//! Tauri commands and background queue manager for `yt-dlp` audio downloads.

pub mod args;
mod cover;
pub mod manager;
pub mod probe;
pub mod release_covers;
mod tags;

pub use manager::{YtDlpDownloadManager, YtDlpEnqueueRequest, YtDlpJobDto, YtDlpJobItemDto};
pub use probe::{YtDlpProbeEntryDto, YtDlpProbeResultDto};
pub use release_covers::*;

use super::error::CommandError;
use crate::AppState;
use providers::CatalogItemKind;
use serde::Deserialize;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

pub const YTDLP_DOWNLOAD_PROGRESS_EVENT: &str = "auralune://ytdlp-download-progress";
pub const YTDLP_DOWNLOAD_ITEM_DONE_EVENT: &str = "auralune://ytdlp-download-item-done";

#[tauri::command]
pub async fn ytdlp_probe_url(url: String) -> Result<YtDlpProbeResultDto, CommandError> {
    probe::probe_url(&url).await
}

#[tauri::command]
pub async fn ytdlp_enqueue(
    request: YtDlpEnqueueRequest,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<YtDlpJobDto, CommandError> {
    state.ytdlp_downloads.set_app_handle(app);
    state.ytdlp_downloads.enqueue(request).await
}

#[derive(Deserialize)]
pub struct YtDlpProviderItemRequest {
    pub provider_id: String,
    pub kind: CatalogItemKind,
    pub external_id: String,
    pub title: Option<String>,
}

#[tauri::command]
pub async fn ytdlp_enqueue_provider_items(
    request: YtDlpProviderItemRequest,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<YtDlpJobDto, CommandError> {
    if request.provider_id != providers::youtube::PROVIDER_ID {
        return Err(CommandError::validation(
            "Direct downloads are only supported for YouTube Music.",
        ));
    }
    let (url, download_playlist) =
        args::youtube_provider_item_url(request.kind, &request.external_id)?;

    let mut defaults = state
        .db
        .get_app_settings(&[
            "ytdlp_default_dir",
            "ytdlp_default_format",
            "ytdlp_default_bitrate",
            "ytdlp_default_folder_structure",
        ])
        .await
        .unwrap_or_default();
    let request = YtDlpEnqueueRequest {
        url,
        title: request.title,
        target_dir: defaults.remove("ytdlp_default_dir"),
        format: defaults.remove("ytdlp_default_format"),
        bitrate: defaults.remove("ytdlp_default_bitrate"),
        download_playlist: Some(download_playlist),
        folder_structure: defaults.remove("ytdlp_default_folder_structure"),
        ..Default::default()
    };
    ytdlp_enqueue(request, app, state).await
}

#[tauri::command]
pub async fn ytdlp_cancel(
    job_id: String,
    state: State<'_, AppState>,
) -> Result<YtDlpJobDto, CommandError> {
    state.ytdlp_downloads.cancel(&job_id)
}

#[tauri::command]
pub async fn ytdlp_retry(
    job_id: String,
    state: State<'_, AppState>,
) -> Result<YtDlpJobDto, CommandError> {
    state.ytdlp_downloads.retry(&job_id).await
}

#[tauri::command]
pub async fn ytdlp_list_jobs(state: State<'_, AppState>) -> Result<Vec<YtDlpJobDto>, CommandError> {
    Ok(state.ytdlp_downloads.list_jobs())
}

#[tauri::command]
pub async fn ytdlp_clear_finished(state: State<'_, AppState>) -> Result<usize, CommandError> {
    Ok(state.ytdlp_downloads.clear_finished())
}

#[tauri::command]
pub async fn open_downloads_window(app: AppHandle) -> Result<(), CommandError> {
    if let Some(window) = app.get_webview_window("downloads") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(
        &app,
        "downloads",
        WebviewUrl::App("index.html?view=downloads".into()),
    )
    .title("Auralune — Downloads")
    .inner_size(960.0, 740.0)
    .min_inner_size(640.0, 480.0)
    .resizable(true)
    .use_https_scheme(true)
    .center()
    .build()
    .map_err(|e| CommandError::internal(format!("Failed to open Downloads window: {e}")))?;

    Ok(())
}
