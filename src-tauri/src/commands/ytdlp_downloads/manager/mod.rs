//! FIFO queue manager and background runner for `yt-dlp` audio downloads.

mod dto;
mod files;
mod import;
mod job;
mod place;
mod runner;
mod staging;

use super::args::{
    DownloadArgsSpec, ParsedProgress, YtDlpError, YtDlpStdoutLine, build_download_args,
    build_output_template, ffmpeg_missing_message, imported_format_label, is_expected_output,
    is_ffmpeg_available, is_youtube_url, needs_ffmpeg, normalize_bitrate,
    normalize_folder_structure, parse_error_line, parse_stdout_line, resolve_dest_dir,
    ytdlp_audio_format,
};
use super::{YTDLP_DOWNLOAD_ITEM_DONE_EVENT, YTDLP_DOWNLOAD_PROGRESS_EVENT};
use crate::clock::unix_millis;
use crate::commands::error::CommandError;
use audio_engine::AudioEngine;
use audio_engine::sync::LockExt;
use downloads::DownloadJobState;
use library::LibraryScanner;
use metadata::CoverArtArchiveClient;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use storage::{Database, TrackRecord};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::watch;
use tracing::{error, info, warn};

pub use dto::*;
use files::format_failure_message;
use job::{JobItemRecord, JobRecord, StderrLog};

const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(100);

const CONCURRENCY_SETTING_KEY: &str = "ytdlp_max_concurrency";

static JOB_SEQ: AtomicU64 = AtomicU64::new(1);

type CmdFactory = Arc<dyn Fn() -> tokio::process::Command + Send + Sync>;

/// The queue that waiting songs are swapped in once they are downloaded.
#[derive(Clone)]
struct QueueLink {
    engine: Arc<AudioEngine>,
    save: Arc<dyn Fn() + Send + Sync>,
}

/// Manages queued and active `yt-dlp` download jobs, emitting progress/completion events.
#[derive(Clone)]
pub struct YtDlpDownloadManager {
    db: Arc<Database>,
    scanner: Arc<LibraryScanner>,
    app_handle: Arc<OnceLock<AppHandle>>,
    jobs: Arc<Mutex<Vec<JobRecord>>>,
    max_concurrency: Arc<AtomicUsize>,
    /// Held while a finished song is put in place and indexed.
    placing: Arc<tokio::sync::Mutex<()>>,
    cmd_factory: CmdFactory,
    skip_env_checks: bool,
    /// Where the YouTube sign-in keeps its cookies. Each run gets a copy.
    youtube_cookies: Option<PathBuf>,
    queue: Option<QueueLink>,
    /// Where YouTube songs get the covers of their releases from.
    cover_stores: Option<Arc<CoverArtArchiveClient>>,
}

impl YtDlpDownloadManager {
    pub fn new(db: Arc<Database>, scanner: Arc<LibraryScanner>) -> Self {
        Self {
            db,
            scanner,
            app_handle: Arc::new(OnceLock::new()),
            jobs: Arc::new(Mutex::new(Vec::new())),
            max_concurrency: Arc::new(AtomicUsize::new(1)),
            placing: Arc::new(tokio::sync::Mutex::new(())),
            cmd_factory: Arc::new(crate::platform::env::ytdlp_tokio_command),
            skip_env_checks: false,
            youtube_cookies: None,
            queue: None,
            cover_stores: None,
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
            placing: Arc::new(tokio::sync::Mutex::new(())),
            cmd_factory: Arc::new(factory),
            skip_env_checks: true,
            youtube_cookies: None,
            queue: None,
            cover_stores: None,
        }
    }

    /// Lets YouTube downloads use the sign-in in `cookies_file`, as playback does, so a signed-in
    /// account downloads the same formats it streams.
    pub fn with_youtube_cookies(mut self, cookies_file: PathBuf) -> Self {
        self.youtube_cookies = Some(cookies_file);
        self
    }

    /// Lets songs that wait in the queue of `engine` play from their file once they are downloaded.
    /// `save` is called when that changed the queue.
    pub fn with_queue(
        mut self,
        engine: Arc<AudioEngine>,
        save: impl Fn() + Send + Sync + 'static,
    ) -> Self {
        self.queue = Some(QueueLink {
            engine,
            save: Arc::new(save),
        });
        self
    }

    /// Gives YouTube songs the covers of their releases, as far as `stores` has them.
    pub fn with_cover_stores(mut self, stores: Arc<CoverArtArchiveClient>) -> Self {
        self.cover_stores = Some(stores);
        self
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
            if !tokio::task::spawn_blocking(crate::platform::env::is_ytdlp_available).await? {
                return Err(CommandError::tool_missing(format!(
                    "yt-dlp is not installed. Install it in {} to download audio from URLs.",
                    providers::youtube::TOOLS_SETTINGS_HINT
                )));
            }
        }

        let audio_fmt = ytdlp_audio_format(req.format.as_deref()).to_string();
        if !self.skip_env_checks
            && needs_ffmpeg(&audio_fmt, &clean_url)
            && !tokio::task::spawn_blocking(is_ffmpeg_available).await?
        {
            return Err(CommandError::tool_missing(ffmpeg_missing_message(
                &audio_fmt, &clean_url,
            )));
        }

        let target_dir = req.target_dir.clone();
        let dest_dir =
            tokio::task::spawn_blocking(move || resolve_dest_dir(target_dir.as_deref())).await??;
        tokio::fs::create_dir_all(&dest_dir)
            .await
            .map_err(|e| CommandError::from(e).context("Failed to create the target directory"))?;

        if let Ok(Some(raw)) = self.db.get_app_setting(CONCURRENCY_SETTING_KEY).await
            && let Ok(parsed) = raw.trim().parse::<usize>()
        {
            self.max_concurrency
                .store(parsed.clamp(1, 3), Ordering::Relaxed);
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
            listed_entries: None,
            repeated_items: 0,
            items: initial_items,
            error: None,
            created_at_ms: unix_millis(),
            completed_at_ms: None,
            cancel_tx,
        };
        let dto = record.to_dto();

        {
            let mut jobs = self.jobs.lock_safe();
            jobs.push(record);
        }
        self.emit_progress(&dto);
        self.schedule_dispatch();
        Ok(dto)
    }

    pub fn list_jobs(&self) -> Vec<YtDlpJobDto> {
        self.jobs
            .lock_safe()
            .iter()
            .map(JobRecord::to_dto)
            .collect()
    }

    pub fn cancel(&self, job_id: &str) -> Result<YtDlpJobDto, CommandError> {
        let dto = {
            let mut jobs = self.jobs.lock_safe();
            let Some(job) = jobs.iter_mut().find(|j| j.id == job_id) else {
                return Err(CommandError::not_found(format!(
                    "Download job not found: {job_id}"
                )));
            };
            match job.state {
                DownloadJobState::Pending => {
                    job.state = DownloadJobState::Cancelled;
                    job.completed_at_ms = Some(unix_millis());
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

        self.jobs
            .lock_safe()
            .iter()
            .find(|j| j.id == job_id)
            .map(JobRecord::to_dto)
            .ok_or_else(|| CommandError::not_found(format!("Download job not found: {job_id}")))
    }

    pub fn clear_finished(&self) -> usize {
        let mut jobs = self.jobs.lock_safe();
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
        let picked = {
            let mut jobs = self.jobs.lock_safe();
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
            picked
        };

        for (job_id, cancel_rx, dto) in picked {
            self.emit_progress(&dto);
            let manager = self.clone();
            tokio::spawn(async move {
                manager.run_job(job_id, cancel_rx).await;
                manager.schedule_dispatch();
            });
        }
    }
}
