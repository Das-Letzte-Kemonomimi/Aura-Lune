//! One job in the queue: its items, state and progress.

use super::*;

#[derive(Clone)]
pub(super) struct JobItemRecord {
    pub(super) id: String,
    pub(super) video_id: Option<String>,
    pub(super) title: String,
    pub(super) state: DownloadJobState,
    pub(super) percent: f32,
    pub(super) downloaded_bytes: Option<u64>,
    pub(super) total_bytes: Option<u64>,
    pub(super) speed_bytes_per_sec: Option<f64>,
    pub(super) eta_seconds: Option<u64>,
    pub(super) file_path: Option<String>,
    pub(super) format: Option<String>,
    pub(super) track: Option<TrackRecord>,
    pub(super) error: Option<String>,
}

impl JobItemRecord {
    pub(super) fn to_dto(&self) -> YtDlpJobItemDto {
        YtDlpJobItemDto {
            id: self.id.clone(),
            external_id: self.video_id.clone(),
            title: self.title.clone(),
            state: self.state,
            percent: self.percent,
            downloaded_bytes: self.downloaded_bytes,
            total_bytes: self.total_bytes,
            speed_bytes_per_sec: self.speed_bytes_per_sec,
            eta_seconds: self.eta_seconds,
            file_path: self.file_path.clone(),
            format: self.format.clone(),
            track: self.track.clone(),
            error: self.error.clone(),
        }
    }
}

pub(super) struct JobRecord {
    pub(super) id: String,
    pub(super) url: String,
    pub(super) title: String,
    pub(super) dest_dir: PathBuf,
    pub(super) audio_fmt: String,
    pub(super) bitrate: String,
    pub(super) folder_structure: String,
    pub(super) is_playlist: bool,
    pub(super) max_items: Option<u32>,
    pub(super) selected_indices: Vec<usize>,
    pub(super) state: DownloadJobState,
    pub(super) percent: f32,
    pub(super) speed_bytes_per_sec: Option<f64>,
    pub(super) eta_seconds: Option<u64>,
    pub(super) completed_items: usize,
    pub(super) total_items: usize,
    pub(super) items: Vec<JobItemRecord>,
    pub(super) error: Option<String>,
    pub(super) created_at_ms: u64,
    pub(super) completed_at_ms: Option<u64>,
    pub(super) cancel_tx: watch::Sender<bool>,
}

impl JobRecord {
    pub(super) fn to_dto(&self) -> YtDlpJobDto {
        YtDlpJobDto {
            id: self.id.clone(),
            url: self.url.clone(),
            title: self.title.clone(),
            dest_dir: self.dest_dir.to_string_lossy().into_owned(),
            format: self.audio_fmt.clone(),
            bitrate: self.bitrate.clone(),
            folder_structure: self.folder_structure.clone(),
            is_playlist: self.is_playlist,
            state: self.state,
            percent: self.percent,
            speed_bytes_per_sec: self.speed_bytes_per_sec,
            eta_seconds: self.eta_seconds,
            completed_items: self.completed_items,
            total_items: self.total_items,
            items: self.items.iter().map(JobItemRecord::to_dto).collect(),
            error: self.error.clone(),
            created_at_ms: self.created_at_ms,
            completed_at_ms: self.completed_at_ms,
        }
    }

    pub(super) fn recompute_progress(&mut self) {
        if self.is_playlist {
            let denom = self.total_items.max(self.items.len()).max(1);
            let sum: f32 = self
                .items
                .iter()
                .map(|item| match item.state {
                    DownloadJobState::Completed => 100.0,
                    _ => item.percent.clamp(0.0, 100.0),
                })
                .sum();
            self.percent = (sum / denom as f32).clamp(0.0, 100.0);
        } else if let Some(first) = self.items.first() {
            self.percent = match first.state {
                DownloadJobState::Completed => 100.0,
                _ => first.percent.clamp(0.0, 100.0),
            };
        }
    }

    pub(super) fn apply_progress(&mut self, p: &ParsedProgress) {
        let idx = self.find_or_insert_item(p.video_id.as_deref(), p.title.as_deref());
        let item = &mut self.items[idx];
        if item.state != DownloadJobState::Completed {
            item.state = DownloadJobState::Downloading;
        }
        if let Some(title) = p.title.as_deref()
            && (item.title.is_empty() || item.title == self.url || item.title == self.title)
        {
            item.title = title.to_string();
        }
        if let Some(pct) = p.percent {
            item.percent = pct;
        }
        if p.downloaded_bytes.is_some() {
            item.downloaded_bytes = p.downloaded_bytes;
        }
        if p.total_bytes.is_some() {
            item.total_bytes = p.total_bytes;
        }
        item.speed_bytes_per_sec = p.speed_bytes_per_sec;
        item.eta_seconds = p.eta_seconds;

        self.speed_bytes_per_sec = p.speed_bytes_per_sec;
        self.eta_seconds = p.eta_seconds;
        if self.is_playlist {
            self.total_items = self.total_items.max(self.items.len());
        }
        self.recompute_progress();
    }

    pub(super) fn find_or_insert_item(
        &mut self,
        video_id: Option<&str>,
        title: Option<&str>,
    ) -> usize {
        if let Some(vid) = video_id {
            if let Some(pos) = self
                .items
                .iter()
                .position(|i| i.video_id.as_deref() == Some(vid))
            {
                return pos;
            }
            if !self.is_playlist
                && let Some(first) = self.items.first_mut()
                && first.video_id.is_none()
            {
                first.video_id = Some(vid.to_string());
                return 0;
            }
        } else if !self.is_playlist && !self.items.is_empty() {
            return 0;
        } else if let Some(pos) = self
            .items
            .iter()
            .position(|i| i.state == DownloadJobState::Downloading)
        {
            return pos;
        }

        let seq = self.items.len() + 1;
        let item_title = title
            .map(str::to_string)
            .unwrap_or_else(|| format!("Track {seq}"));
        self.items.push(JobItemRecord {
            id: format!("{}-item-{seq}", self.id),
            video_id: video_id.map(str::to_string),
            title: item_title,
            state: DownloadJobState::Downloading,
            percent: 0.0,
            downloaded_bytes: None,
            total_bytes: None,
            speed_bytes_per_sec: None,
            eta_seconds: None,
            file_path: None,
            format: None,
            track: None,
            error: None,
        });
        self.items.len() - 1
    }
}
