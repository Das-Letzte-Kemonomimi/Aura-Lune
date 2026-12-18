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
use tauri::{AppHandle, State};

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
