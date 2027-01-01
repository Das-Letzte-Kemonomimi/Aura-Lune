//! What the download list sends to and receives from the frontend.

use super::*;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct YtDlpEnqueueRequest {
    pub url: String,
    pub title: Option<String>,
    pub target_dir: Option<String>,
    pub format: Option<String>,
    pub bitrate: Option<String>,
    pub download_playlist: Option<bool>,
    pub max_items: Option<u32>,
    pub selected_indices: Option<Vec<usize>>,
    pub folder_structure: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtDlpJobItemDto {
    pub id: String,
    /// The source's own id of the track (a YouTube video id), once yt-dlp has reported it.
    pub external_id: Option<String>,
    pub title: String,
    pub state: DownloadJobState,
    pub percent: f32,
    pub downloaded_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub speed_bytes_per_sec: Option<f64>,
    pub eta_seconds: Option<u64>,
    pub file_path: Option<String>,
    pub format: Option<String>,
    pub track: Option<TrackRecord>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtDlpJobDto {
    pub id: String,
    pub url: String,
    pub title: String,
    pub dest_dir: String,
    pub format: String,
    pub bitrate: String,
    pub folder_structure: String,
    pub is_playlist: bool,
    /// The limit and the chosen songs of a list job, so that a retry asks for the same ones.
    pub max_items: Option<u32>,
    pub selected_indices: Vec<usize>,
    pub state: DownloadJobState,
    pub percent: f32,
    pub speed_bytes_per_sec: Option<f64>,
    pub eta_seconds: Option<u64>,
    pub completed_items: usize,
    pub total_items: usize,
    pub items: Vec<YtDlpJobItemDto>,
    pub error: Option<String>,
    pub created_at_ms: u64,
    pub completed_at_ms: Option<u64>,
}

#[derive(Clone, Serialize)]
pub(super) struct YtDlpProgressEvent<'a> {
    pub(super) job: &'a YtDlpJobDto,
}

#[derive(Clone, Serialize)]
pub(super) struct YtDlpItemDoneEvent<'a> {
    pub(super) job_id: &'a str,
    pub(super) item: &'a YtDlpJobItemDto,
}
