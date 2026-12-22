//! FIFO queue manager and background runner for `yt-dlp` audio downloads.

use super::args::{
    build_download_args, build_output_template, imported_format_label, is_ffmpeg_available,
    needs_ffmpeg, normalize_bitrate, normalize_folder_structure, parse_stdout_line,
    resolve_dest_dir, ytdlp_audio_format, DownloadArgsSpec, ParsedProgress, YtDlpStdoutLine,
};
use super::{YTDLP_DOWNLOAD_ITEM_DONE_EVENT, YTDLP_DOWNLOAD_PROGRESS_EVENT};
use crate::commands::error::CommandError;
use downloads::DownloadJobState;
use library::LibraryScanner;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use storage::{Database, TrackRecord};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::watch;
use tracing::{error, info, warn};

const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(100);
const YTDLP_JOB_TIMEOUT: Duration = Duration::from_secs(60 * 60);
const MAX_STDERR_LINES: usize = 40;
const CONCURRENCY_SETTING_KEY: &str = "ytdlp_max_concurrency";

static JOB_SEQ: AtomicU64 = AtomicU64::new(1);

fn lock_safe<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtDlpProgressEvent {
    pub job: YtDlpJobDto,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtDlpItemDoneEvent {
    pub job_id: String,
    pub item: YtDlpJobItemDto,
}

#[derive(Clone)]
struct JobItemRecord {
    id: String,
    video_id: Option<String>,
    title: String,
    state: DownloadJobState,
    percent: f32,
    downloaded_bytes: Option<u64>,
    total_bytes: Option<u64>,
    speed_bytes_per_sec: Option<f64>,
    eta_seconds: Option<u64>,
    file_path: Option<String>,
    format: Option<String>,
    track: Option<TrackRecord>,
    error: Option<String>,
}

impl JobItemRecord {
    fn to_dto(&self) -> YtDlpJobItemDto {
        YtDlpJobItemDto {
            id: self.id.clone(),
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

struct JobRecord {
    id: String,
    url: String,
    title: String,
    dest_dir: PathBuf,
    audio_fmt: String,
    bitrate: String,
    folder_structure: String,
    is_playlist: bool,
    max_items: Option<u32>,
    selected_indices: Vec<usize>,
    state: DownloadJobState,
    percent: f32,
    speed_bytes_per_sec: Option<f64>,
    eta_seconds: Option<u64>,
    completed_items: usize,
    total_items: usize,
    items: Vec<JobItemRecord>,
    error: Option<String>,
    created_at_ms: u64,
    completed_at_ms: Option<u64>,
    cancel_tx: watch::Sender<bool>,
}

impl JobRecord {
    fn to_dto(&self) -> YtDlpJobDto {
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

    fn recompute_progress(&mut self) {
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

    fn apply_progress(&mut self, p: &ParsedProgress) {
        let idx = self.find_or_insert_item(p.video_id.as_deref(), p.title.as_deref());
        let item = &mut self.items[idx];
        if item.state != DownloadJobState::Completed {
            item.state = DownloadJobState::Downloading;
        }
        if let Some(title) = p.title.as_deref() {
            if item.title.is_empty() || item.title == self.url || item.title == self.title {
                item.title = title.to_string();
            }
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

    fn find_or_insert_item(&mut self, video_id: Option<&str>, title: Option<&str>) -> usize {
        if let Some(vid) = video_id {
            if let Some(pos) = self
                .items
                .iter()
                .position(|i| i.video_id.as_deref() == Some(vid))
            {
                return pos;
            }
            if !self.is_playlist {
                if let Some(first) = self.items.first_mut() {
                    if first.video_id.is_none() {
                        first.video_id = Some(vid.to_string());
                        return 0;
                    }
                }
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

type CmdFactory = Arc<dyn Fn() -> tokio::process::Command + Send + Sync>;

/// Manages queued and active `yt-dlp` download jobs, emitting progress/completion events.
#[derive(Clone)]
pub struct YtDlpDownloadManager {
    db: Arc<Database>,
    scanner: Arc<LibraryScanner>,
    app_handle: Arc<OnceLock<AppHandle>>,
    jobs: Arc<Mutex<Vec<JobRecord>>>,
    max_concurrency: Arc<AtomicUsize>,
    cmd_factory: CmdFactory,
    skip_env_checks: bool,
}

impl YtDlpDownloadManager {
    pub fn new(db: Arc<Database>, scanner: Arc<LibraryScanner>) -> Self {
        Self {
            db,
            scanner,
            app_handle: Arc::new(OnceLock::new()),
            jobs: Arc::new(Mutex::new(Vec::new())),
            max_concurrency: Arc::new(AtomicUsize::new(1)),
            cmd_factory: Arc::new(crate::setup::ytdlp_tokio_command),
            skip_env_checks: false,
        }
    }

    /// Test-only constructor injecting a custom command factory and skipping live DNS/tool checks.
    pub fn with_command_factory<F>(
        db: Arc<Database>,
        scanner: Arc<LibraryScanner>,
        factory: F,
    ) -> Self
    where
        F: Fn() -> tokio::process::Command + Send + Sync + 'static,
    {
        Self {
            db,
            scanner,
            app_handle: Arc::new(OnceLock::new()),
            jobs: Arc::new(Mutex::new(Vec::new())),
            max_concurrency: Arc::new(AtomicUsize::new(1)),
            cmd_factory: Arc::new(factory),
            skip_env_checks: true,
        }
    }

    pub fn set_app_handle(&self, handle: AppHandle) {
        let _ = self.app_handle.set(handle);
    }

    pub fn set_max_concurrency(&self, max: usize) {
        self.max_concurrency
            .store(max.clamp(1, 3), Ordering::Relaxed);
        self.schedule_dispatch();
    }

    fn emit_progress(&self, dto: &YtDlpJobDto) {
        if let Some(app) = self.app_handle.get() {
            let _ = app.emit(
                YTDLP_DOWNLOAD_PROGRESS_EVENT,
                YtDlpProgressEvent { job: dto.clone() },
            );
        }
    }

    fn emit_item_done(&self, job_id: &str, item: &YtDlpJobItemDto) {
        if let Some(app) = self.app_handle.get() {
            let _ = app.emit(
                YTDLP_DOWNLOAD_ITEM_DONE_EVENT,
                YtDlpItemDoneEvent {
                    job_id: job_id.to_string(),
                    item: item.clone(),
                },
            );
        }
    }

    pub async fn enqueue(&self, req: YtDlpEnqueueRequest) -> Result<YtDlpJobDto, CommandError> {
        let clean_url = req.url.trim().to_string();
        if clean_url.is_empty() {
            return Err(CommandError::validation("The URL must not be empty."));
        }
        if !clean_url.starts_with("http://") && !clean_url.starts_with("https://") {
            return Err(CommandError::validation(
                "Invalid URL protocol (https:// required).",
            ));
        }
        if !self.skip_env_checks {
            metadata::net_guard::ensure_public_https_url(&clean_url).await?;
            if !crate::setup::is_ytdlp_available() {
                return Err(CommandError::tool_missing(format!(
                    "yt-dlp is not installed. Install it in {} to download audio from URLs.",
                    providers::youtube::TOOLS_SETTINGS_HINT
                )));
            }
        }

        let audio_fmt = ytdlp_audio_format(req.format.as_deref()).to_string();
        if !self.skip_env_checks && needs_ffmpeg(&audio_fmt) && !is_ffmpeg_available() {
            return Err(CommandError::tool_missing(format!(
                "Converting audio to {} requires ffmpeg. Install ffmpeg from your system package manager, or choose Original (no conversion).",
                audio_fmt.to_uppercase()
            )));
        }

        let dest_dir = resolve_dest_dir(req.target_dir.as_deref())?;
        tokio::fs::create_dir_all(&dest_dir)
            .await
            .map_err(|e| CommandError::from(e).context("Failed to create the target directory"))?;

        if let Ok(Some(raw)) = self.db.get_app_setting(CONCURRENCY_SETTING_KEY).await {
            if let Ok(parsed) = raw.trim().parse::<usize>() {
                self.max_concurrency
                    .store(parsed.clamp(1, 3), Ordering::Relaxed);
            }
        }

        let bitrate = normalize_bitrate(req.bitrate.as_deref()).to_string();
        let folder_structure =
            normalize_folder_structure(req.folder_structure.as_deref()).to_string();
        let is_playlist = req.download_playlist.unwrap_or(false);
        let selected_indices: Vec<usize> = req
            .selected_indices
            .unwrap_or_default()
            .into_iter()
            .filter(|&i| i > 0)
            .collect();
        let seq = JOB_SEQ.fetch_add(1, Ordering::Relaxed);
        let job_id = format!("ytdlp-{seq}");
        let title = req
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| clean_url.clone());

        let total_items = if is_playlist {
            if !selected_indices.is_empty() {
                selected_indices.len()
            } else {
                req.max_items.unwrap_or(0) as usize
            }
        } else {
            1
        };

        let initial_items = if is_playlist {
            Vec::new()
        } else {
            vec![JobItemRecord {
                id: format!("{job_id}-item-1"),
                video_id: None,
                title: title.clone(),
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
            }]
        };

        let (cancel_tx, _) = watch::channel(false);
        let record = JobRecord {
            id: job_id,
            url: clean_url,
            title,
            dest_dir,
            audio_fmt,
            bitrate,
            folder_structure,
            is_playlist,
            max_items: req.max_items,
            selected_indices,
            state: DownloadJobState::Pending,
            percent: 0.0,
            speed_bytes_per_sec: None,
            eta_seconds: None,
            completed_items: 0,
            total_items,
            items: initial_items,
            error: None,
            created_at_ms: now_ms(),
            completed_at_ms: None,
            cancel_tx,
        };
        let dto = record.to_dto();

        {
            let mut jobs = lock_safe(&self.jobs);
            jobs.push(record);
        }
        self.emit_progress(&dto);
        self.schedule_dispatch();
        Ok(dto)
    }

    pub fn list_jobs(&self) -> Vec<YtDlpJobDto> {
        lock_safe(&self.jobs)
            .iter()
            .map(JobRecord::to_dto)
            .collect()
    }

    pub fn cancel(&self, job_id: &str) -> Result<YtDlpJobDto, CommandError> {
        let dto = {
            let mut jobs = lock_safe(&self.jobs);
            let Some(job) = jobs.iter_mut().find(|j| j.id == job_id) else {
                return Err(CommandError::not_found(format!(
                    "Download job not found: {job_id}"
                )));
            };
            match job.state {
                DownloadJobState::Pending => {
                    job.state = DownloadJobState::Cancelled;
                    job.completed_at_ms = Some(now_ms());
                    for item in &mut job.items {
                        if item.state == DownloadJobState::Pending {
                            item.state = DownloadJobState::Cancelled;
                        }
                    }
                    Some(job.to_dto())
                }
                DownloadJobState::Downloading => {
                    let _ = job.cancel_tx.send(true);
                    Some(job.to_dto())
                }
                DownloadJobState::Paused
                | DownloadJobState::Completed
                | DownloadJobState::Failed
                | DownloadJobState::Cancelled => None,
            }
        };

        if let Some(ref updated) = dto {
            self.emit_progress(updated);
            return Ok(updated.clone());
        }

        lock_safe(&self.jobs)
            .iter()
            .find(|j| j.id == job_id)
            .map(JobRecord::to_dto)
            .ok_or_else(|| CommandError::not_found(format!("Download job not found: {job_id}")))
    }

    pub fn clear_finished(&self) -> usize {
        let mut jobs = lock_safe(&self.jobs);
        let before = jobs.len();
        jobs.retain(|j| {
            !matches!(
                j.state,
                DownloadJobState::Completed
                    | DownloadJobState::Failed
                    | DownloadJobState::Cancelled
            )
        });
        before - jobs.len()
    }

    fn schedule_dispatch(&self) {
        let limit = self.max_concurrency.load(Ordering::Relaxed).clamp(1, 3);
        let to_spawn: Vec<(String, watch::Receiver<bool>)> = {
            let mut jobs = lock_safe(&self.jobs);
            let active = jobs
                .iter()
                .filter(|j| j.state == DownloadJobState::Downloading)
                .count();
            let slots = limit.saturating_sub(active);
            let mut picked = Vec::new();
            for job in jobs.iter_mut() {
                if picked.len() >= slots {
                    break;
                }
                if job.state == DownloadJobState::Pending {
                    job.state = DownloadJobState::Downloading;
                    picked.push((job.id.clone(), job.cancel_tx.subscribe(), job.to_dto()));
                }
            }
            for (_, _, dto) in &picked {
                self.emit_progress(dto);
            }
            picked.into_iter().map(|(id, rx, _)| (id, rx)).collect()
        };

        for (job_id, cancel_rx) in to_spawn {
            let manager = self.clone();
            tokio::spawn(async move {
                manager.run_job(job_id, cancel_rx).await;
                manager.schedule_dispatch();
            });
        }
    }

    async fn run_job(&self, job_id: String, mut cancel_rx: watch::Receiver<bool>) {
        let snapshot = {
            let jobs = lock_safe(&self.jobs);
            jobs.iter().find(|j| j.id == job_id).map(|j| {
                (
                    j.url.clone(),
                    j.dest_dir.clone(),
                    j.audio_fmt.clone(),
                    j.bitrate.clone(),
                    j.folder_structure.clone(),
                    j.is_playlist,
                    j.max_items,
                    j.selected_indices.clone(),
                )
            })
        };
        let Some((
            url,
            dest_dir,
            audio_fmt,
            bitrate,
            folder_structure,
            is_playlist,
            max_items,
            selected_indices,
        )) = snapshot
        else {
            return;
        };

        let start_time = SystemTime::now();
        let output_template = build_output_template(&dest_dir, Some(&folder_structure));
        let cli_args = build_download_args(&DownloadArgsSpec {
            url: &url,
            output_template: &output_template,
            audio_fmt: &audio_fmt,
            bitrate: &bitrate,
            is_playlist,
            max_items,
            selected_indices: &selected_indices,
        });

        let mut cmd = (self.cmd_factory)();
        cmd.args(&cli_args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        crate::setup::lower_child_priority(&mut cmd);

        info!("Starting yt-dlp download job {job_id} for {url}");
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                self.finish_failed(&job_id, format!("Failed to start yt-dlp: {e}"));
                return;
            }
        };

        let stderr_lines = Arc::new(Mutex::new(Vec::<String>::new()));
        let stderr_task = child.stderr.take().map(|stderr| {
            let buf = Arc::clone(&stderr_lines);
            tokio::spawn(async move {
                let mut reader = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    let trimmed = line.trim().to_string();
                    if !trimmed.is_empty() {
                        let mut guard = lock_safe(&buf);
                        if guard.len() >= MAX_STDERR_LINES {
                            guard.remove(0);
                        }
                        guard.push(trimmed);
                    }
                }
            })
        });

        let mut stdout_lines = child.stdout.take().map(|s| BufReader::new(s).lines());
        let mut last_emit = Instant::now() - PROGRESS_EMIT_INTERVAL;
        let deadline = tokio::time::Instant::now() + YTDLP_JOB_TIMEOUT;
        let mut indexed_paths: Vec<PathBuf> = Vec::new();
        let mut timed_out = false;
        let mut cancelled = *cancel_rx.borrow();

        loop {
            if cancelled {
                break;
            }
            let Some(ref mut lines) = stdout_lines else {
                break;
            };
            tokio::select! {
                _ = cancel_rx.changed() => {
                    if *cancel_rx.borrow() {
                        cancelled = true;
                        break;
                    }
                }
                _ = tokio::time::sleep_until(deadline) => {
                    timed_out = true;
                    break;
                }
                line_res = lines.next_line() => {
                    match line_res {
                        Ok(Some(line)) => {
                            match parse_stdout_line(&line) {
                                Some(YtDlpStdoutLine::Progress(p)) => {
                                    let dto = {
                                        let mut jobs = lock_safe(&self.jobs);
                                        if let Some(job) = jobs.iter_mut().find(|j| j.id == job_id) {
                                            job.apply_progress(&p);
                                            Some(job.to_dto())
                                        } else {
                                            None
                                        }
                                    };
                                    if let Some(dto) = dto {
                                        if last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
                                            self.emit_progress(&dto);
                                            last_emit = Instant::now();
                                        }
                                    }
                                }
                                Some(YtDlpStdoutLine::ItemDone { video_id, source_url, filepath }) => {
                                    if !providers::shared::is_file_inside_dir(&dest_dir, &filepath) {
                                        warn!(
                                            "Ignoring yt-dlp output path outside target dir {}: {}",
                                            dest_dir.display(),
                                            filepath.display()
                                        );
                                        continue;
                                    }
                                    let effective_url = source_url.as_deref().unwrap_or(&url);
                                    let indexed = self
                                        .index_and_mark(&filepath, &audio_fmt, effective_url)
                                        .await;
                                    indexed_paths.push(filepath.clone());
                                    self.record_item_done(
                                        &job_id,
                                        video_id.as_deref(),
                                        &filepath,
                                        &audio_fmt,
                                        indexed,
                                    );
                                    last_emit = Instant::now();
                                }
                                None => {}
                            }
                        }
                        Ok(None) | Err(_) => break,
                    }
                }
            }
        }

        if cancelled || timed_out {
            let _ = child.kill().await;
            let _ = child.wait().await;
            if let Some(t) = stderr_task {
                t.abort();
            }
            if cancelled {
                cleanup_part_files(&dest_dir, start_time).await;
                self.finish_cancelled(&job_id);
            } else {
                self.finish_failed(
                    &job_id,
                    "yt-dlp download timed out (60 min limit).".to_string(),
                );
            }
            return;
        }

        let status = child.wait().await;
        if let Some(t) = stderr_task {
            let _ = t.await;
        }

        // Re-check cancel in case cancel raced with process exit.
        if *cancel_rx.borrow() {
            cleanup_part_files(&dest_dir, start_time).await;
            self.finish_cancelled(&job_id);
            return;
        }

        let is_ok = status
            .as_ref()
            .is_ok_and(|s| s.success() || s.code() == Some(101));

        if is_ok && indexed_paths.is_empty() {
            let discovered = discover_recent_audio(&dest_dir, start_time).await;
            for path in discovered {
                let indexed = self.index_and_mark(&path, &audio_fmt, &url).await;
                indexed_paths.push(path.clone());
                self.record_item_done(&job_id, None, &path, &audio_fmt, indexed);
            }
        }

        if !is_ok && indexed_paths.is_empty() {
            let detail = {
                let guard = lock_safe(&stderr_lines);
                guard.join(" | ")
            };
            let msg = format_failure_message(&detail, &audio_fmt);
            error!("yt-dlp job {job_id} failed: {msg}");
            self.finish_failed(&job_id, msg);
            return;
        }

        let dto = {
            let mut jobs = lock_safe(&self.jobs);
            let Some(job) = jobs.iter_mut().find(|j| j.id == job_id) else {
                return;
            };
            job.state = DownloadJobState::Completed;
            job.percent = 100.0;
            job.speed_bytes_per_sec = None;
            job.eta_seconds = Some(0);
            job.completed_at_ms = Some(now_ms());
            if job.total_items < job.completed_items {
                job.total_items = job.completed_items;
            }
            job.to_dto()
        };
        self.emit_progress(&dto);
    }

    async fn index_and_mark(
        &self,
        filepath: &Path,
        audio_fmt: &str,
        source_url: &str,
    ) -> Result<Option<TrackRecord>, CommandError> {
        let paths = [filepath.to_path_buf()];
        self.scanner
            .scan_paths(&paths, &self.db)
            .await
            .map_err(|e| CommandError::from(e).context("Failed to index downloaded track"))?;

        let canonical_str = domain::paths::strip_verbatim_prefix(
            filepath
                .canonicalize()
                .unwrap_or_else(|_| filepath.to_path_buf()),
        )
        .to_string_lossy()
        .into_owned();
        let raw_str = filepath.to_string_lossy().into_owned();
        let lookup_paths = if canonical_str == raw_str {
            vec![canonical_str]
        } else {
            vec![canonical_str, raw_str]
        };

        if let Err(e) = self
            .db
            .mark_tracks_source(&lookup_paths, "ytdlp", Some(source_url))
            .await
        {
            warn!("Failed to mark ytdlp source on {}: {e}", filepath.display());
        }

        let tracks = self
            .db
            .get_tracks_with_album_by_paths(&lookup_paths)
            .await
            .unwrap_or_default();
        let _ = audio_fmt;
        Ok(tracks.into_values().next().map(|(t, _)| t))
    }

    fn record_item_done(
        &self,
        job_id: &str,
        video_id: Option<&str>,
        filepath: &Path,
        audio_fmt: &str,
        indexed: Result<Option<TrackRecord>, CommandError>,
    ) {
        let (track, err_msg) = match indexed {
            Ok(t) => (t, None),
            Err(e) => (None, Some(e.to_string())),
        };
        let path_str = filepath.to_string_lossy().into_owned();
        let fmt_label = imported_format_label(audio_fmt, filepath);
        let fallback_title = filepath
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Downloaded track".to_string());

        let (item_dto, job_dto) = {
            let mut jobs = lock_safe(&self.jobs);
            let Some(job) = jobs.iter_mut().find(|j| j.id == job_id) else {
                return;
            };
            let idx = job.find_or_insert_item(video_id, Some(&fallback_title));
            let item = &mut job.items[idx];
            item.state = DownloadJobState::Completed;
            item.percent = 100.0;
            item.speed_bytes_per_sec = None;
            item.eta_seconds = Some(0);
            item.file_path = Some(path_str);
            item.format = Some(fmt_label);
            if let Some(ref tr) = track {
                item.title = tr.title.clone();
            } else if item.title.is_empty() {
                item.title = fallback_title;
            }
            item.track = track;
            item.error = err_msg;
            let item_dto = item.to_dto();

            job.completed_items = job
                .items
                .iter()
                .filter(|i| i.state == DownloadJobState::Completed)
                .count();
            job.total_items = job.total_items.max(job.items.len());
            job.recompute_progress();
            (item_dto, job.to_dto())
        };

        self.emit_item_done(job_id, &item_dto);
        self.emit_progress(&job_dto);
    }

    fn finish_cancelled(&self, job_id: &str) {
        let dto = {
            let mut jobs = lock_safe(&self.jobs);
            let Some(job) = jobs.iter_mut().find(|j| j.id == job_id) else {
                return;
            };
            job.state = DownloadJobState::Cancelled;
            job.speed_bytes_per_sec = None;
            job.eta_seconds = None;
            job.completed_at_ms = Some(now_ms());
            for item in &mut job.items {
                if matches!(
                    item.state,
                    DownloadJobState::Pending | DownloadJobState::Downloading
                ) {
                    item.state = DownloadJobState::Cancelled;
                }
            }
            job.to_dto()
        };
        self.emit_progress(&dto);
    }

    fn finish_failed(&self, job_id: &str, message: String) {
        let dto = {
            let mut jobs = lock_safe(&self.jobs);
            let Some(job) = jobs.iter_mut().find(|j| j.id == job_id) else {
                return;
            };
            job.state = DownloadJobState::Failed;
            job.error = Some(message.clone());
            job.speed_bytes_per_sec = None;
            job.eta_seconds = None;
            job.completed_at_ms = Some(now_ms());
            for item in &mut job.items {
                if matches!(
                    item.state,
                    DownloadJobState::Pending | DownloadJobState::Downloading
                ) {
                    item.state = DownloadJobState::Failed;
                    item.error = Some(message.clone());
                }
            }
            job.to_dto()
        };
        self.emit_progress(&dto);
    }
}

fn format_failure_message(stderr_detail: &str, audio_fmt: &str) -> String {
    let lower = stderr_detail.to_ascii_lowercase();
    if needs_ffmpeg(audio_fmt) && (lower.contains("ffmpeg") || lower.contains("ffprobe")) {
        return format!(
            "Audio conversion to {} failed because ffmpeg is missing or unusable. Install ffmpeg from your package manager, or choose Original (no conversion). ({stderr_detail})",
            audio_fmt.to_uppercase()
        );
    }
    if stderr_detail.is_empty() {
        "yt-dlp download failed.".to_string()
    } else {
        format!("Download failed: {stderr_detail}")
    }
}

fn is_part_filename(name: &str) -> bool {
    name.ends_with(".part") || name.ends_with(".ytdl") || name.contains(".part-Frag")
}

async fn cleanup_part_files(dest_dir: &Path, since: SystemTime) {
    let cutoff = since.checked_sub(Duration::from_secs(5)).unwrap_or(since);
    let mut dirs = vec![dest_dir.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        let Ok(mut rd) = tokio::fs::read_dir(&dir).await else {
            continue;
        };
        while let Ok(Some(entry)) = rd.next_entry().await {
            let Ok(ft) = entry.file_type().await else {
                continue;
            };
            let path = entry.path();
            if ft.is_dir() {
                dirs.push(path);
            } else if ft.is_file() {
                let name = entry.file_name();
                if is_part_filename(&name.to_string_lossy()) {
                    let recent = entry
                        .metadata()
                        .await
                        .ok()
                        .and_then(|m| m.modified().ok())
                        .is_some_and(|m| m >= cutoff);
                    if recent {
                        let _ = tokio::fs::remove_file(&path).await;
                    }
                }
            }
        }
    }
}

async fn discover_recent_audio(dest_dir: &Path, since: SystemTime) -> Vec<PathBuf> {
    let cutoff = since.checked_sub(Duration::from_secs(5)).unwrap_or(since);
    let mut dirs = vec![dest_dir.to_path_buf()];
    let mut discovered = Vec::new();
    while let Some(dir) = dirs.pop() {
        let Ok(mut rd) = tokio::fs::read_dir(&dir).await else {
            continue;
        };
        while let Ok(Some(entry)) = rd.next_entry().await {
            let Ok(ft) = entry.file_type().await else {
                continue;
            };
            let path = entry.path();
            if ft.is_dir() {
                dirs.push(path);
            } else if ft.is_file()
                && domain::paths::has_allowed_extension(&path, domain::paths::AUDIO_EXTENSIONS)
            {
                if let Ok(meta) = entry.metadata().await {
                    if let Ok(modified) = meta.modified() {
                        if modified >= cutoff {
                            discovered.push((path, modified));
                        }
                    }
                }
            }
        }
    }
    discovered.sort_by_key(|(_, m)| *m);
    discovered.into_iter().map(|(p, _)| p).collect()
}
