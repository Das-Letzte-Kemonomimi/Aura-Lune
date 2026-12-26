//! One job in the queue: its items, state and progress.

use super::*;

const MAX_STDERR_LINES: usize = 40;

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

/// What one run of yt-dlp wrote to stderr.
#[derive(Default)]
pub(super) struct StderrLog {
    /// The last lines, for the message of a job that got nothing.
    tail: VecDeque<String>,
    /// The `ERROR:` lines that name a video. Kept apart, so warnings cannot push them out.
    by_video: Vec<(String, String)>,
    /// The different `ERROR:` lines that name none, oldest first.
    unnamed: Vec<String>,
}

impl StderrLog {
    pub(super) fn push(&mut self, line: &str) {
        if line.is_empty() {
            return;
        }
        match parse_error_line(line) {
            Some(YtDlpError {
                video_id: Some(id),
                message,
            }) => self.by_video.push((id, message)),
            // A cover that could not be embedded never costs a song, so it explains no failure.
            Some(YtDlpError { message, .. })
                if !is_cover_error(&message) && !self.unnamed.contains(&message) =>
            {
                self.unnamed.push(message);
            }
            _ => {}
        }
        if self.tail.len() >= MAX_STDERR_LINES {
            self.tail.pop_front();
        }
        self.tail.push_back(line.to_string());
    }

    pub(super) fn detail(&self) -> String {
        self.tail
            .iter()
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join(" | ")
    }

    /// yt-dlp's reason for one song. A job of a single song owns every error; in a list, an
    /// error without an id is this song's only if there is no other to confuse it with.
    fn reason_for(&self, video_id: Option<&str>, in_list: bool) -> Option<&str> {
        let named = match video_id {
            Some(id) => self.by_video.iter().rev().find(|(video, _)| video == id),
            None if !in_list => self.by_video.last(),
            None => None,
        };
        if let Some((_, message)) = named {
            return Some(message);
        }
        match self.unnamed.as_slice() {
            [only] => Some(only),
            [.., last] if !in_list => Some(last),
            _ => None,
        }
    }
}

fn is_cover_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("thumbnail")
        || lower.contains("mutagen")
        || lower.contains("unable to embed")
        // What embedding into an MP3 says. A failed conversion says "audio conversion failed: …".
        || lower == "conversion failed!"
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
    /// yt-dlp's own count of the list, once it has reported one, capped by `max_items`.
    pub(super) listed_entries: Option<usize>,
    /// How often the list named a song it had already delivered: one item, but counted again.
    pub(super) repeated_items: usize,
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
            max_items: self.max_items,
            selected_indices: self.selected_indices.clone(),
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
            // The size of a list inside a list is only known once yt-dlp reaches it.
            self.percent = self.percent.max((sum / denom as f32).clamp(0.0, 100.0));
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
        // Fragmented audio has only an estimate of its size, so yt-dlp's percentage can fall.
        if let Some(pct) = p.percent {
            item.percent = item.percent.max(pct);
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
        self.apply_listed_entries(p.listed_entries);
        self.recompute_progress();
    }

    /// The item a `DONE` line belongs to, with the list counted as that line reports it.
    pub(super) fn item_for_done(
        &mut self,
        video_id: Option<&str>,
        title: Option<&str>,
        listed_entries: Option<usize>,
    ) -> usize {
        let idx = self.find_or_insert_item(video_id, title);
        if video_id.is_some() && self.items[idx].state == DownloadJobState::Completed {
            self.repeated_items += 1;
        }
        self.apply_listed_entries(listed_entries);
        idx
    }

    /// Takes over yt-dlp's count of the list it is going through, from either of its two lines.
    pub(super) fn apply_listed_entries(&mut self, listed: Option<usize>) {
        // An address that names only a list is downloaded whole even with the playlist switch off.
        if !self.is_playlist && listed.is_some_and(|n| n > 1) {
            self.is_playlist = true;
            // yt-dlp got neither, so a retry must not start applying them.
            self.max_items = None;
            self.selected_indices.clear();
        }
        if !self.is_playlist {
            return;
        }
        if let Some(entries) = listed {
            self.listed_entries = Some(self.limit().map_or(entries, |max| entries.min(max)));
        }
        if let Some(entries) = self.listed_entries {
            self.total_items = entries.saturating_sub(self.repeated_items);
        }
        self.total_items = self.total_items.max(self.items.len());
    }

    /// The "max items" of a list job, if one is set.
    fn limit(&self) -> Option<usize> {
        self.max_items
            .filter(|&max| max > 0)
            .map(|max| max as usize)
    }

    /// Gives the job its final state after a run, judged by its songs and not by yt-dlp's exit
    /// code. `failure` is the message of a job that got nothing.
    pub(super) fn finish_run(&mut self, log: &StderrLog, failure: String) {
        let in_list = self.is_playlist;
        // A song that could not be moved out of staging says so better than yt-dlp can.
        let failed_already = self
            .items
            .iter()
            .find(|i| i.state == DownloadJobState::Failed)
            .and_then(|i| i.error.clone());
        for item in &mut self.items {
            if matches!(
                item.state,
                DownloadJobState::Pending | DownloadJobState::Downloading
            ) {
                item.state = DownloadJobState::Failed;
                item.error = Some(
                    log.reason_for(item.video_id.as_deref(), in_list)
                        .map(str::to_string)
                        .unwrap_or_else(|| {
                            if in_list {
                                "yt-dlp could not finish this song.".to_string()
                            } else {
                                failure.clone()
                            }
                        }),
                );
                item.speed_bytes_per_sec = None;
                item.eta_seconds = None;
            }
        }
        // A song yt-dlp refused before its first progress line is known only from its error.
        if self.is_playlist {
            for (video_id, reason) in &log.by_video {
                if self
                    .items
                    .iter()
                    .any(|i| i.video_id.as_deref() == Some(video_id))
                {
                    continue;
                }
                let idx = self.find_or_insert_item(Some(video_id), Some(video_id));
                self.items[idx].state = DownloadJobState::Failed;
                self.items[idx].error = Some(reason.clone());
            }
        }

        self.completed_items = self
            .items
            .iter()
            .filter(|i| i.state == DownloadJobState::Completed)
            .count();
        self.speed_bytes_per_sec = None;
        self.completed_at_ms = Some(unix_millis());
        if self.is_playlist {
            // Without yt-dlp's count, only the songs seen can be counted.
            let listed = self.listed_entries.unwrap_or(0);
            let mut total = listed
                .saturating_sub(self.repeated_items)
                .max(self.items.len());
            // A song that failed to extract does not use up the limit: yt-dlp takes the next one.
            if let Some(max) = self.limit() {
                let reached = self.completed_items + self.repeated_items >= max;
                total = if reached {
                    self.completed_items
                } else {
                    total.min(max)
                };
            }
            self.total_items = total;
        }

        if self.completed_items == 0 {
            self.state = DownloadJobState::Failed;
            self.error = Some(failed_already.unwrap_or(failure));
            self.eta_seconds = None;
            return;
        }
        self.state = DownloadJobState::Completed;
        self.percent = 100.0;
        self.eta_seconds = Some(0);
        let total = self.total_items.max(self.completed_items);
        self.total_items = total;
        let missing = total - self.completed_items;
        self.error = if missing > 0 {
            Some(format!(
                "{missing} of {total} songs could not be downloaded."
            ))
        } else {
            // What a finished song has to say, such as a file the library cannot import.
            self.items
                .iter()
                .filter(|i| i.state == DownloadJobState::Completed)
                .find_map(|i| i.error.clone())
        };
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
