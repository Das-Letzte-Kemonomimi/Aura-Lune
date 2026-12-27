//! Tauri commands and background queue manager for `yt-dlp` audio downloads.

pub mod args;
mod cover;
pub mod manager;
pub mod probe;
pub mod release_covers;
mod tags;

pub use manager::{
    YtDlpDownloadManager, YtDlpEnqueueRequest, YtDlpItemDoneEvent, YtDlpJobDto, YtDlpJobItemDto,
    YtDlpProgressEvent,
};
pub use probe::{YtDlpProbeEntryDto, YtDlpProbeResultDto};
pub use release_covers::*;

use super::error::CommandError;
use crate::AppState;
use serde::{Deserialize, Serialize};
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtDlpProviderItemRequest {
    pub provider_id: String,
    pub kind: String,
    pub external_id: String,
    pub title: Option<String>,
}

#[tauri::command]
pub async fn ytdlp_enqueue_provider_items(
    request: YtDlpProviderItemRequest,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<YtDlpJobDto, CommandError> {
    if !request.provider_id.trim().eq_ignore_ascii_case("youtube") {
        return Err(CommandError::validation(
            "Direct downloads are only supported for YouTube Music.",
        ));
    }
    let (url, download_playlist) =
        args::youtube_provider_item_url(&request.kind, &request.external_id)?;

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
    let target_dir = defaults.remove("ytdlp_default_dir");
    let format = defaults.remove("ytdlp_default_format");
    let bitrate = defaults.remove("ytdlp_default_bitrate");
    let folder_structure = defaults.remove("ytdlp_default_folder_structure");

    state.ytdlp_downloads.set_app_handle(app);
    state
        .ytdlp_downloads
        .enqueue(YtDlpEnqueueRequest {
            url,
            title: request.title,
            target_dir,
            format,
            bitrate,
            download_playlist: Some(download_playlist),
            max_items: None,
            selected_indices: None,
            folder_structure,
        })
        .await
}

#[tauri::command]
pub async fn ytdlp_cancel(
    job_id: String,
    state: State<'_, AppState>,
) -> Result<YtDlpJobDto, CommandError> {
    state.ytdlp_downloads.cancel(&job_id)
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
