//! One job in the queue: its items, state and progress.

use super::*;

const MAX_STDERR_LINES: usize = 40;

/// What yt-dlp's errors say when YouTube hands out an address and then refuses it.
pub(super) const REFUSED: &str = "HTTP Error 403";

/// What one run of yt-dlp wrote to stderr.
#[derive(Default)]
pub(super) struct StderrLog {
    /// The last different lines, for the message of a job that got nothing.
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
        // A list can fail with the same words for every song.
        if self.tail.iter().any(|known| known == line) {
            return;
        }
        if self.tail.len() >= MAX_STDERR_LINES {
            self.tail.pop_front();
        }
        self.tail.push_back(line.to_string());
    }

    pub(super) fn detail(&self) -> String {
        Vec::from_iter(self.tail.iter().map(String::as_str)).join(" | ")
    }

    /// Whether the site refused a song that it had just given an address for.
    pub(super) fn has_refusal(&self) -> bool {
        let named = self.by_video.iter().map(|(_, message)| message);
        named.chain(&self.unnamed).any(|m| m.contains(REFUSED))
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

/// A job of the list, with what only the manager needs to know about it.
pub(super) struct JobRecord {
    pub(super) dto: YtDlpJobDto,
    pub(super) dest_dir: PathBuf,
    /// yt-dlp's own count of the list, once it has reported one, capped by `max_items`.
    listed_entries: Option<usize>,
    /// How often the list named a song it had already delivered: one item, but counted again.
    repeated_items: usize,
    /// How many items the job has ever had, which numbers the next one.
    numbered_items: usize,
    /// The files that were there before the user's retry. They were played or queued back then.
    pub(super) kept_files: Vec<String>,
    pub(super) cancel_tx: watch::Sender<bool>,
}

fn new_item(job_id: &str, number: usize, title: String) -> YtDlpJobItemDto {
    YtDlpJobItemDto {
        id: format!("{job_id}-item-{number}"),
        external_id: None,
        title,
        state: DownloadJobState::Pending,
        percent: 0.0,
        downloaded_bytes: None,
        total_bytes: None,
        speed_bytes_per_sec: None,
        eta_seconds: None,
        file_path: None,
        format: None,
        track: None,
        error: None,
    }
}

fn is_unfinished(item: &YtDlpJobItemDto) -> bool {
    matches!(
        item.state,
        DownloadJobState::Pending | DownloadJobState::Downloading
    )
}

fn is_completed(item: &YtDlpJobItemDto) -> bool {
    item.state == DownloadJobState::Completed
}

impl JobRecord {
    pub(super) fn new(url: String, dest_dir: PathBuf, req: YtDlpEnqueueRequest) -> Self {
        let seq = JOB_SEQ.fetch_add(1, Ordering::Relaxed);
        let id = format!("ytdlp-{seq}");
        let title = req.title.as_deref().map(str::trim);
        let title = title.filter(|title| !title.is_empty()).unwrap_or(&url);
        let is_playlist = req.download_playlist.unwrap_or(false);
        let mut selected_indices = req.selected_indices.unwrap_or_default();
        selected_indices.retain(|&index| index > 0);
        let (items, total_items) = match selected_indices.len() {
            _ if !is_playlist => (vec![new_item(&id, 1, title.to_string())], 1),
            0 => (Vec::new(), req.max_items.unwrap_or(0) as usize),
            selected => (Vec::new(), selected),
        };
        Self {
            numbered_items: items.len(),
            kept_files: Vec::new(),
            dto: YtDlpJobDto {
                id,
                title: title.to_string(),
                url,
                dest_dir: dest_dir.to_string_lossy().into_owned(),
                format: ytdlp_audio_format(req.format.as_deref()).to_string(),
                bitrate: normalize_bitrate(req.bitrate.as_deref()).to_string(),
                folder_structure: normalize_folder_structure(req.folder_structure.as_deref())
                    .to_string(),
                is_playlist,
                max_items: req.max_items,
                selected_indices,
                state: DownloadJobState::Pending,
                percent: 0.0,
                speed_bytes_per_sec: None,
                eta_seconds: None,
                completed_items: 0,
                total_items,
                items,
                error: None,
                created_at_ms: unix_millis(),
                completed_at_ms: None,
            },
            dest_dir,
            listed_entries: None,
            repeated_items: 0,
            cancel_tx: watch::channel(false).0,
        }
    }

    /// Ends the job before it was through. What it has not finished ends the same way.
    pub(super) fn stop(&mut self, state: DownloadJobState, error: Option<String>) {
        let job = &mut self.dto;
        for item in job.items.iter_mut().filter(|item| is_unfinished(item)) {
            item.state = state;
            item.error.clone_from(&error);
        }
        job.state = state;
        job.error = error;
        job.speed_bytes_per_sec = None;
        job.eta_seconds = None;
        job.completed_at_ms = Some(unix_millis());
    }

    /// Puts a job that has ended back in the queue. The songs of a YouTube list that are still on
    /// disk stay; those of other sites come again, as two of them may share an id. Blocking.
    pub(super) fn restart(&mut self) {
        let is_list = self.dto.is_playlist;
        let can_skip = is_list && is_youtube_url(&self.dto.url);
        let on_disk = |item: &YtDlpJobItemDto| {
            let path = item.file_path.as_ref().filter(|_| is_completed(item));
            path.is_some_and(|path| Path::new(path).exists())
        };
        let files = self.dto.items.iter().filter(|item| on_disk(item));
        let files = files.filter_map(|item| item.file_path.clone());
        self.kept_files.extend(files);
        self.kept_files.retain(|path| Path::new(path).exists());

        let skips = |item: &YtDlpJobItemDto| can_skip && item.external_id.is_some();
        self.dto.items.retain(|item| skips(item) && on_disk(item));
        if self.dto.items.is_empty() {
            self.repeated_items = 0;
        }
        if !is_list {
            self.add_item(self.dto.title.clone());
        }
        let job = &mut self.dto;
        job.state = DownloadJobState::Pending;
        job.percent = 0.0;
        job.error = None;
        job.completed_at_ms = None;
        self.cancel_tx = watch::channel(false).0;
        self.recount();
    }

    fn add_item(&mut self, title: String) -> &mut YtDlpJobItemDto {
        self.numbered_items += 1;
        let item = new_item(&self.dto.id, self.numbered_items, title);
        self.dto.items.push_mut(item)
    }

    /// The ids of the songs a further run of a YouTube list can leave out.
    pub(super) fn delivered_ids(&self) -> Vec<String> {
        if !self.dto.is_playlist || !is_youtube_url(&self.dto.url) {
            return Vec::new();
        }
        let done = self.dto.items.iter().filter(|item| is_completed(item));
        done.filter_map(|item| item.external_id.clone()).collect()
    }

    /// The "max items" less what yt-dlp has counted towards it.
    pub(super) fn remaining_limit(&self) -> Option<u32> {
        let max = self.limit()?;
        let done = self.dto.items.iter().filter(|item| is_completed(item));
        let used = done.count() + self.repeated_items;
        Some(max.saturating_sub(used).max(1) as u32)
    }

    pub(super) fn has_song(&self) -> bool {
        self.dto.items.iter().any(is_completed)
    }

    /// Whether the song with this id is there already.
    pub(super) fn has_delivered(&self, video_id: &str) -> bool {
        let mut done = self.dto.items.iter().filter(|item| is_completed(item));
        done.any(|item| item.external_id.as_deref() == Some(video_id))
    }

    /// Counts the songs after one came in.
    pub(super) fn recount(&mut self) {
        let job = &mut self.dto;
        job.completed_items = job.items.iter().filter(|item| is_completed(item)).count();
        job.total_items = job.total_items.max(job.items.len());
        self.recompute_progress();
    }

    pub(super) fn recompute_progress(&mut self) {
        let job = &mut self.dto;
        let percent = |item: &YtDlpJobItemDto| match item.state {
            DownloadJobState::Completed => 100.0,
            _ => item.percent.clamp(0.0, 100.0),
        };
        if job.is_playlist {
            let songs = job.total_items.max(job.items.len()).max(1);
            let sum: f32 = job.items.iter().map(percent).sum();
            // The size of a list inside a list is only known once yt-dlp reaches it.
            job.percent = job.percent.max((sum / songs as f32).clamp(0.0, 100.0));
        } else if let Some(song) = job.items.first() {
            job.percent = percent(song);
        }
    }

    pub(super) fn apply_progress(&mut self, p: &ParsedProgress) {
        let idx = self.find_or_insert_item(p.video_id.as_deref(), p.title.as_deref());
        let job = &mut self.dto;
        let item = &mut job.items[idx];
        if !is_completed(item) {
            item.state = DownloadJobState::Downloading;
        }
        if let Some(title) = p.title.as_deref()
            && (item.title.is_empty() || item.title == job.url || item.title == job.title)
        {
            item.title = title.to_string();
        }
        // Fragmented audio has only an estimate of its size, so yt-dlp's percentage can fall.
        item.percent = item.percent.max(p.percent.unwrap_or(0.0));
        item.downloaded_bytes = p.downloaded_bytes.or(item.downloaded_bytes);
        item.total_bytes = p.total_bytes.or(item.total_bytes);
        item.speed_bytes_per_sec = p.speed_bytes_per_sec;
        item.eta_seconds = p.eta_seconds;

        job.speed_bytes_per_sec = p.speed_bytes_per_sec;
        job.eta_seconds = p.eta_seconds;
        self.apply_listed_entries(p.listed_entries);
        self.recompute_progress();
    }

    /// The item a `DONE` line belongs to, with the list counted as that line reports it.
    pub(super) fn item_for_done(
        &mut self,
        video_id: Option<&str>,
        title: Option<&str>,
        listed_entries: Option<usize>,
    ) -> &mut YtDlpJobItemDto {
        let idx = self.find_or_insert_item(video_id, title);
        if video_id.is_some() && is_completed(&self.dto.items[idx]) {
            self.repeated_items += 1;
        }
        self.apply_listed_entries(listed_entries);
        &mut self.dto.items[idx]
    }

    /// Takes over yt-dlp's count of the list it is going through, from either of its two lines.
    pub(super) fn apply_listed_entries(&mut self, listed: Option<usize>) {
        // An address that names only a list is downloaded whole even with the playlist switch off.
        if !self.dto.is_playlist && listed.is_some_and(|n| n > 1) {
            self.dto.is_playlist = true;
            // yt-dlp got neither, so a retry must not start applying them.
            self.dto.max_items = None;
            self.dto.selected_indices.clear();
        }
        if !self.dto.is_playlist {
            return;
        }
        if let Some(entries) = listed {
            self.listed_entries = Some(self.limit().map_or(entries, |max| entries.min(max)));
        }
        if let Some(entries) = self.listed_entries {
            self.dto.total_items = entries.saturating_sub(self.repeated_items);
        }
        self.dto.total_items = self.dto.total_items.max(self.dto.items.len());
    }

    /// The "max items" of a list job, if one is set.
    fn limit(&self) -> Option<usize> {
        let max = self.dto.max_items.filter(|&max| max > 0)?;
        Some(max as usize)
    }

    /// Gives the job its final state after a run, judged by its songs and not by yt-dlp's exit
    /// code. `failure` is the message of a job that got nothing.
    pub(super) fn finish_run(&mut self, log: &StderrLog, failure: String) {
        let in_list = self.dto.is_playlist;
        // A song that could not be moved out of staging says so better than yt-dlp can.
        let mut failed = self.dto.items.iter();
        let failed_already = failed
            .find(|i| i.state == DownloadJobState::Failed)
            .and_then(|i| i.error.clone());
        for item in self.dto.items.iter_mut().filter(|item| is_unfinished(item)) {
            let reason = match log.reason_for(item.external_id.as_deref(), in_list) {
                Some(reason) => reason,
                None if in_list => "yt-dlp could not finish this song.",
                None => &failure,
            };
            item.state = DownloadJobState::Failed;
            item.error = Some(reason.to_string());
            item.speed_bytes_per_sec = None;
            item.eta_seconds = None;
        }
        if in_list {
            self.add_refused_songs(log);
        }

        self.recount_after_run();
        let job = &mut self.dto;
        job.speed_bytes_per_sec = None;
        job.completed_at_ms = Some(unix_millis());
        if job.completed_items == 0 {
            job.state = DownloadJobState::Failed;
            job.error = Some(failed_already.unwrap_or(failure));
            job.eta_seconds = None;
            return;
        }
        job.state = DownloadJobState::Completed;
        job.percent = 100.0;
        job.eta_seconds = Some(0);
        let (total, missing) = (job.total_items, job.total_items - job.completed_items);
        job.error = if missing > 0 {
            Some(format!(
                "{missing} of {total} songs could not be downloaded."
            ))
        } else {
            // What a finished song has to say, such as a file the library cannot import.
            let mut done = job.items.iter().filter(|item| is_completed(item));
            done.find_map(|item| item.error.clone())
        };
    }

    /// Adds the songs yt-dlp refused before their first progress line: only its errors name them.
    fn add_refused_songs(&mut self, log: &StderrLog) {
        for (video_id, reason) in &log.by_video {
            let mut items = self.dto.items.iter();
            if items.any(|item| item.external_id.as_ref() == Some(video_id)) {
                continue;
            }
            let idx = self.find_or_insert_item(Some(video_id), Some(video_id));
            self.dto.items[idx].state = DownloadJobState::Failed;
            self.dto.items[idx].error = Some(reason.clone());
        }
    }

    fn recount_after_run(&mut self) {
        let completed = self.dto.items.iter().filter(|i| is_completed(i)).count();
        self.dto.completed_items = completed;
        if self.dto.is_playlist {
            // Without yt-dlp's count, only the songs seen can be counted.
            let listed = self.listed_entries.unwrap_or(0);
            let total = listed.saturating_sub(self.repeated_items);
            let total = total.max(self.dto.items.len());
            // A song that failed to extract does not use up the limit: yt-dlp takes the next one.
            self.dto.total_items = match self.limit() {
                Some(max) if completed + self.repeated_items >= max => completed,
                Some(max) => total.min(max),
                None => total,
            };
        }
        if completed > 0 {
            self.dto.total_items = self.dto.total_items.max(completed);
        }
    }

    pub(super) fn find_or_insert_item(
        &mut self,
        video_id: Option<&str>,
        title: Option<&str>,
    ) -> usize {
        let job = &mut self.dto;
        let known = match video_id {
            Some(id) => {
                let mut items = job.items.iter();
                items.position(|item| item.external_id.as_deref() == Some(id))
            }
            None if !job.is_playlist && !job.items.is_empty() => Some(0),
            None => {
                let mut items = job.items.iter();
                items.position(|item| item.state == DownloadJobState::Downloading)
            }
        };
        if let Some(known) = known {
            return known;
        }
        if !job.is_playlist
            && let Some(first) = job.items.first_mut()
            && first.external_id.is_none()
        {
            first.external_id = video_id.map(str::to_string);
            return 0;
        }

        let title = match title {
            Some(title) => title.to_string(),
            None => format!("Track {}", job.items.len() + 1),
        };
        let item = self.add_item(title);
        item.external_id = video_id.map(str::to_string);
        item.state = DownloadJobState::Downloading;
        self.dto.items.len() - 1
    }
}
