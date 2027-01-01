//! FIFO queue manager and background runner for `yt-dlp` audio downloads.

mod dto;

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
use crate::commands::paths::is_web_url;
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
use tracing::{info, warn};

pub use dto::*;
use dto::{YtDlpItemDoneEvent, YtDlpProgressEvent};
use job::{JobRecord, REFUSED, StderrLog};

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
    pub fn with_command_factory(
        db: Arc<Database>,
        scanner: Arc<LibraryScanner>,
        factory: impl Fn() -> tokio::process::Command + Send + Sync + 'static,
    ) -> Self {
        Self {
            cmd_factory: Arc::new(factory),
            skip_env_checks: true,
            ..Self::new(db, scanner)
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

    /// Runs `work` on a job. None when the list has no such job.
    fn with_job<T>(&self, job_id: &str, work: impl FnOnce(&mut JobRecord) -> T) -> Option<T> {
        let mut jobs = self.jobs.lock_safe();
        jobs.iter_mut().find(|job| job.dto.id == job_id).map(work)
    }

    /// Changes a job and shows the change.
    fn update_job(&self, job_id: &str, change: impl FnOnce(&mut JobRecord)) {
        let changed = self.with_job(job_id, |job| {
            change(job);
            job.dto.clone()
        });
        if let Some(job) = changed {
            self.emit_progress(&job);
        }
    }

    fn emit_progress(&self, job: &YtDlpJobDto) {
        if let Some(app) = self.app_handle.get() {
            let _ = app.emit(YTDLP_DOWNLOAD_PROGRESS_EVENT, YtDlpProgressEvent { job });
        }
    }

    fn emit_item_done(&self, job_id: &str, item: &YtDlpJobItemDto) {
        if let Some(app) = self.app_handle.get() {
            let event = YtDlpItemDoneEvent { job_id, item };
            let _ = app.emit(YTDLP_DOWNLOAD_ITEM_DONE_EVENT, event);
        }
    }

    pub async fn enqueue(&self, mut req: YtDlpEnqueueRequest) -> Result<YtDlpJobDto, CommandError> {
        let url = req.url.trim().to_string();
        if url.is_empty() {
            return Err(CommandError::validation("The URL must not be empty."));
        }
        if !is_web_url(&url) {
            return Err(CommandError::validation(
                "Invalid URL protocol (https:// required).",
            ));
        }
        let format = ytdlp_audio_format(req.format.as_deref());
        self.ensure_can_run(format, &url).await?;

        let target_dir = req.target_dir.take();
        let dest_dir =
            tokio::task::spawn_blocking(move || resolve_dest_dir(target_dir.as_deref())).await??;
        tokio::fs::create_dir_all(&dest_dir)
            .await
            .map_err(|e| CommandError::from(e).context("Failed to create the target directory"))?;

        if let Ok(Some(raw)) = self.db.get_app_setting(CONCURRENCY_SETTING_KEY).await
            && let Ok(jobs) = raw.trim().parse::<usize>()
        {
            self.max_concurrency
                .store(jobs.clamp(1, 3), Ordering::Relaxed);
        }

        let job = JobRecord::new(url, dest_dir, req);
        let dto = job.dto.clone();
        self.jobs.lock_safe().push(job);
        self.emit_progress(&dto);
        self.schedule_dispatch();
        Ok(dto)
    }

    async fn ensure_can_run(&self, format: &str, url: &str) -> Result<(), CommandError> {
        if self.skip_env_checks {
            return Ok(());
        }
        metadata::net_guard::ensure_public_https_url(url).await?;
        let (format, url) = (format.to_string(), url.to_string());
        tokio::task::spawn_blocking(move || ensure_tools(&format, &url)).await?
    }

    /// Downloads what is missing of a job that has ended, as the same job. One that waits or runs
    /// stays as it is, so a second click adds nothing.
    pub async fn retry(&self, job_id: &str) -> Result<YtDlpJobDto, CommandError> {
        let job = self.with_job(job_id, |job| (job.dto.clone(), job.dest_dir.clone()));
        let (dto, dest_dir) = job.ok_or_else(|| job_not_found(job_id))?;
        if dto.completed_at_ms.is_none() {
            return Ok(dto);
        }
        self.ensure_can_run(&dto.format, &dto.url).await?;

        let (manager, id) = (self.clone(), job_id.to_string());
        let restarted = tokio::task::spawn_blocking(move || {
            std::fs::create_dir_all(&dest_dir).map_err(|e| {
                CommandError::from(e).context("Failed to create the target directory")
            })?;
            let restarted = manager.with_job(&id, |job| {
                // Another click may have been quicker.
                if job.dto.completed_at_ms.is_some() {
                    job.restart();
                }
                job.dto.clone()
            });
            restarted.ok_or_else(|| job_not_found(&id))
        });
        let dto = restarted.await??;
        self.emit_progress(&dto);
        self.schedule_dispatch();
        Ok(dto)
    }

    pub fn list_jobs(&self) -> Vec<YtDlpJobDto> {
        let jobs = self.jobs.lock_safe();
        jobs.iter().map(|job| job.dto.clone()).collect()
    }

    pub fn cancel(&self, job_id: &str) -> Result<YtDlpJobDto, CommandError> {
        let cancelled = self.with_job(job_id, |job| {
            let is_active = match job.dto.state {
                DownloadJobState::Pending => {
                    job.stop(DownloadJobState::Cancelled, None);
                    true
                }
                DownloadJobState::Downloading => {
                    job.cancel_tx.send_replace(true);
                    true
                }
                DownloadJobState::Paused
                | DownloadJobState::Completed
                | DownloadJobState::Failed
                | DownloadJobState::Cancelled => false,
            };
            (job.dto.clone(), is_active)
        });
        let (dto, is_active) = cancelled.ok_or_else(|| job_not_found(job_id))?;
        if is_active {
            self.emit_progress(&dto);
        }
        Ok(dto)
    }

    pub fn clear_finished(&self) -> usize {
        let mut jobs = self.jobs.lock_safe();
        let before = jobs.len();
        jobs.retain(|job| job.dto.completed_at_ms.is_none());
        before - jobs.len()
    }

    fn schedule_dispatch(&self) {
        let started: Vec<_> = {
            let mut jobs = self.jobs.lock_safe();
            let active = jobs
                .iter()
                .filter(|job| job.dto.state == DownloadJobState::Downloading)
                .count();
            let free = self.max_concurrency.load(Ordering::Relaxed);
            let free = free.saturating_sub(active);
            jobs.iter_mut()
                .filter(|job| job.dto.state == DownloadJobState::Pending)
                .take(free)
                .map(|job| {
                    job.dto.state = DownloadJobState::Downloading;
                    (job.dto.clone(), job.cancel_tx.subscribe())
                })
                .collect()
        };

        for (job, cancel_rx) in started {
            self.emit_progress(&job);
            let manager = self.clone();
            tokio::spawn(async move {
                manager.run_job(job.id, cancel_rx).await;
                manager.schedule_dispatch();
            });
        }
    }
}

fn job_not_found(job_id: &str) -> CommandError {
    CommandError::not_found(format!("Download job not found: {job_id}"))
}

/// Whether yt-dlp, and ffmpeg where this download needs it, can be used. Blocking.
fn ensure_tools(audio_fmt: &str, url: &str) -> Result<(), CommandError> {
    super::probe::ensure_ytdlp()?;
    if needs_ffmpeg(audio_fmt, url) && !is_ffmpeg_available() {
        return Err(CommandError::tool_missing(ffmpeg_missing_message(
            audio_fmt, url,
        )));
    }
    Ok(())
}
