//! Tauri commands and background queue manager for `yt-dlp` audio downloads.

pub mod args;
pub mod manager;
pub mod probe;

pub use manager::{
    YtDlpDownloadManager, YtDlpEnqueueRequest, YtDlpItemDoneEvent, YtDlpJobDto, YtDlpJobItemDto,
    YtDlpProgressEvent,
};
pub use probe::{YtDlpProbeEntryDto, YtDlpProbeResultDto};

use super::error::CommandError;
use crate::AppState;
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
    .center()
    .build()
    .map_err(|e| CommandError::internal(format!("Failed to open Downloads window: {e}")))?;

    Ok(())
}
