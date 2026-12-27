//! Runs one job's yt-dlp processes and records how it ended.

use super::import::{Delivery, StagedSong, staged_file};
use super::staging::{Staging, remove_abandoned, unreported_songs};
use super::*;
use crate::commands::integrations::search::youtube_cookies::CookieCopy;
use crate::commands::ytdlp_downloads::args::{ID_BYTES, STAGING_DEPTH};
use crate::commands::ytdlp_downloads::cover::CoverFetcher;
use std::collections::HashSet;

const YTDLP_JOB_TIMEOUT: Duration = Duration::from_secs(60 * 60);

/// How long a stopped yt-dlp's pipe is given, in all, to hand over the lines it had written.
const DRAIN_TIMEOUT: Duration = Duration::from_secs(2);

/// How one yt-dlp process ended, as far as the job is concerned.
enum Attempt {
    Cancelled,
    Failed(String),
    /// yt-dlp was through. The songs decide the job's state.
    Exited {
        log: StderrLog,
        failure: String,
    },
    /// Nothing was downloaded and yt-dlp's default player clients may do better.
    RetryWithDefaultClients,
}

/// The finished song a line of yt-dlp names, if it is a `DONE` line.
fn done_song(line: Option<YtDlpStdoutLine>) -> Option<StagedSong> {
    let Some(YtDlpStdoutLine::ItemDone {
        video_id,
        source_url,
        filepath,
        info,
        listed_entries,
    }) = line
    else {
        return None;
    };
    Some(StagedSong {
        path: filepath,
        video_id,
        page_url: source_url,
        title: info
            .as_ref()
            .and_then(|i| i.track.clone().or_else(|| i.title.clone())),
        info,
        listed_entries,
    })
}

impl YtDlpDownloadManager {
    pub(super) async fn run_job(&self, job_id: String, mut cancel_rx: watch::Receiver<bool>) {
        let snapshot = {
            let jobs = self.jobs.lock_safe();
            jobs.iter()
                .find(|j| j.id == job_id)
                .map(|j| (j.url.clone(), j.dest_dir.clone(), j.audio_fmt.clone()))
        };
        let Some((url, dest_dir, audio_fmt)) = snapshot else {
            return;
        };

        let (dir, id) = (dest_dir.clone(), job_id.clone());
        let prepared = tokio::task::spawn_blocking(move || {
            remove_abandoned(&dir);
            Staging::create(&dir, &id)
        })
        .await
        .unwrap_or_else(|e| Err(std::io::Error::other(e)));
        let staging = match prepared {
            Ok(staging) => staging,
            Err(e) => {
                self.finish_failed(
                    &job_id,
                    format!("Failed to prepare the download folder: {e}"),
                );
                return;
            }
        };
        let mut delivery = Delivery {
            url,
            dest_dir,
            audio_fmt,
            attempt_dir: PathBuf::new(),
            claimed: Default::default(),
            covers: CoverFetcher::new(cancel_rx.clone(), self.cover_stores.clone()),
            reported: HashSet::new(),
            lock_file: staging.lock_file(),
            keep_staging: false,
            library_grew: false,
        };

        let mut outcome = self
            .run_attempt(&job_id, &mut cancel_rx, &staging, &mut delivery, 1)
            .await;
        if matches!(outcome, Attempt::RetryWithDefaultClients) {
            info!("Retrying yt-dlp download job {job_id} with the default player clients");
            outcome = self
                .run_attempt(&job_id, &mut cancel_rx, &staging, &mut delivery, 2)
                .await;
        }

        if delivery.library_grew {
            self.regroup_library().await;
        }

        // Before the job reads as ended, so that nothing of it is left by then.
        let keep = delivery.keep_staging;
        let removed = tokio::task::spawn_blocking(move || {
            if !keep {
                staging.remove();
            }
        })
        .await;
        if let Err(e) = removed {
            warn!("yt-dlp job {job_id}: clean-up failed: {e}");
        }

        match outcome {
            Attempt::Cancelled => self.finish_cancelled(&job_id),
            Attempt::Failed(message) => self.finish_failed(&job_id, message),
            Attempt::Exited { log, failure } => self.finish_exited(&job_id, &log, failure),
            // The second run never asks for a third.
            Attempt::RetryWithDefaultClients => {}
        }
    }

    /// This run's own copy of the YouTube sign-in cookies, while somebody is signed in.
    async fn copy_cookies(&self, url: &str) -> Option<CookieCopy> {
        if !is_youtube_url(url) {
            return None;
        }
        CookieCopy::of(self.youtube_cookies.as_ref()?).await
    }

    /// Runs yt-dlp once, in a folder of its own inside `staging`. The second attempt is the one with
    /// yt-dlp's default player clients.
    async fn run_attempt(
        &self,
        job_id: &str,
        cancel_rx: &mut watch::Receiver<bool>,
        staging: &Staging,
        delivery: &mut Delivery,
        attempt: u32,
    ) -> Attempt {
        let snapshot = {
            let jobs = self.jobs.lock_safe();
            jobs.iter().find(|j| j.id == job_id).map(|j| {
                (
                    j.bitrate.clone(),
                    j.folder_structure.clone(),
                    j.is_playlist,
                    j.max_items,
                    j.selected_indices.clone(),
                )
            })
        };
        let Some((bitrate, folder_structure, is_playlist, max_items, selected_indices)) = snapshot
        else {
            return Attempt::Cancelled;
        };

        delivery.attempt_dir = match staging.attempt_dir(attempt) {
            Ok(dir) => dir,
            Err(e) => {
                return Attempt::Failed(format!("Failed to prepare the download folder: {e}"));
            }
        };
        delivery.reported.clear();
        let url = delivery.url.clone();
        let audio_fmt = delivery.audio_fmt.clone();

        let output_template = build_output_template(Some(&folder_structure));
        let cookies = self.copy_cookies(&url).await;
        let use_fallback_client = attempt > 1;
        let spec = DownloadArgsSpec {
            url: &url,
            output_template: &output_template,
            audio_fmt: &audio_fmt,
            bitrate: &bitrate,
            is_playlist,
            max_items,
            selected_indices: &selected_indices,
            cookies_path: cookies.as_ref().map(CookieCopy::path),
            use_fallback_client,
        };
        // Only a run that named a player client has another set of clients left to try.
        let can_retry = !use_fallback_client && spec.player_client_args().is_some();
        let cli_args = build_download_args(&spec);

        let mut cmd = (self.cmd_factory)();
        cmd.args(&cli_args)
            .current_dir(&delivery.attempt_dir)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        crate::platform::env::lower_child_priority(&mut cmd);

        info!("Starting yt-dlp download job {job_id} for {url}");
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => return Attempt::Failed(format!("Failed to start yt-dlp: {e}")),
        };

        // Both pipes are read as bytes: one line that is not UTF-8 must not end the reading.
        let stderr_log = Arc::new(Mutex::new(StderrLog::default()));
        let stderr_task = child.stderr.take().map(|stderr| {
            let log = Arc::clone(&stderr_log);
            tokio::spawn(async move {
                let mut reader = BufReader::new(stderr).split(b'\n');
                while let Ok(Some(raw)) = reader.next_segment().await {
                    log.lock_safe().push(String::from_utf8_lossy(&raw).trim());
                }
            })
        });

        let mut stdout_lines = child.stdout.take().map(|s| BufReader::new(s).split(b'\n'));
        let mut last_emit = Instant::now() - PROGRESS_EMIT_INTERVAL;
        let deadline = tokio::time::Instant::now() + YTDLP_JOB_TIMEOUT;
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
                segment = lines.next_segment() => {
                    let Ok(Some(raw)) = segment else {
                        break;
                    };
                    match parse_stdout_line(&String::from_utf8_lossy(&raw)) {
                        Some(YtDlpStdoutLine::Progress(p)) => {
                            let is_due = last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL;
                            let dto = {
                                let mut jobs = self.jobs.lock_safe();
                                jobs.iter_mut().find(|j| j.id == job_id).and_then(|job| {
                                    job.apply_progress(&p);
                                    is_due.then(|| job.to_dto())
                                })
                            };
                            if let Some(dto) = dto {
                                self.emit_progress(&dto);
                                last_emit = Instant::now();
                            }
                        }
                        line => {
                            if let Some(song) = done_song(line) {
                                self.take_song(job_id, delivery, song).await;
                                last_emit = Instant::now();
                            }
                        }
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
            // Songs that yt-dlp had finished before it was stopped are kept. The deadline is for
            // all lines together: part of yt-dlp may live on and keep writing them.
            let mut finished = Vec::new();
            if let Some(mut lines) = stdout_lines.take() {
                let deadline = tokio::time::Instant::now() + DRAIN_TIMEOUT;
                while let Ok(Ok(Some(raw))) =
                    tokio::time::timeout_at(deadline, lines.next_segment()).await
                {
                    let line = parse_stdout_line(&String::from_utf8_lossy(&raw));
                    finished.extend(done_song(line));
                }
            }
            delivery.covers.stop();
            for song in finished {
                self.take_song(job_id, delivery, song).await;
            }
            return if cancelled {
                Attempt::Cancelled
            } else {
                Attempt::Failed("yt-dlp download timed out (60 min limit).".to_string())
            };
        }

        let status = child.wait().await;
        if let Some(t) = stderr_task {
            let _ = t.await;
        }

        // One that was killed may have left its cookies half written.
        if let Some(cookies) = cookies
            && status.as_ref().is_ok_and(|s| s.code().is_some())
        {
            cookies.keep_refreshed().await;
        }

        // Re-check cancel in case cancel raced with process exit.
        if *cancel_rx.borrow() {
            return Attempt::Cancelled;
        }

        // A killed yt-dlp can leave a file half rewritten, so only one that ended by itself is
        // trusted to have finished what it did not report.
        if status.as_ref().is_ok_and(|s| s.code().is_some()) {
            self.take_unreported_songs(job_id, delivery).await;
        }

        let exit_ok = status
            .as_ref()
            .is_ok_and(|s| s.success() || s.code() == Some(101));
        let log = std::mem::take(&mut *stderr_log.lock_safe());
        let detail = log.detail();
        let got_nothing = {
            let jobs = self.jobs.lock_safe();
            jobs.iter().find(|j| j.id == job_id).is_some_and(|job| {
                job.items
                    .iter()
                    .all(|i| i.state != DownloadJobState::Completed)
            })
        };
        if got_nothing
            && !exit_ok
            && can_retry
            && providers::youtube::should_retry_with_default_client(
                &providers::youtube::classify_ytdlp_error(&detail),
            )
        {
            warn!("yt-dlp job {job_id} failed with the first player client: {detail}");
            return Attempt::RetryWithDefaultClients;
        }
        let failure = if exit_ok && detail.is_empty() {
            "yt-dlp finished without downloading any audio.".to_string()
        } else {
            format_failure_message(&detail, &audio_fmt, &url)
        };
        Attempt::Exited { log, failure }
    }

    /// Imports the finished songs in the attempt's folder that no `DONE` line named.
    async fn take_unreported_songs(&self, job_id: &str, delivery: &mut Delivery) {
        let dir = delivery.attempt_dir.clone();
        let audio_fmt = delivery.audio_fmt.clone();
        let reported = delivery.reported.clone();
        let found =
            tokio::task::spawn_blocking(move || unreported_songs(&dir, &audio_fmt, &reported))
                .await
                .unwrap_or_default();
        for path in found {
            // The folder of a video is named after it.
            let video_id = staged_file(&delivery.attempt_dir, &path)
                .filter(|staged| staged.video_folder.components().count() > STAGING_DEPTH)
                .and_then(|staged| {
                    let name = staged.video_folder.file_name()?;
                    Some(name.to_string_lossy().into_owned())
                })
                // A name this long may be a cut id.
                .filter(|id| id != "NA" && id.len() < ID_BYTES - 3);
            let song = StagedSong {
                path,
                video_id,
                page_url: None,
                title: None,
                info: None,
                listed_entries: None,
            };
            self.take_song(job_id, delivery, song).await;
        }
    }

    fn finish_exited(&self, job_id: &str, log: &StderrLog, failure: String) {
        let dto = {
            let mut jobs = self.jobs.lock_safe();
            let Some(job) = jobs.iter_mut().find(|j| j.id == job_id) else {
                return;
            };
            job.finish_run(log, failure);
            match job.error {
                Some(ref message) if job.state == DownloadJobState::Failed => {
                    error!("yt-dlp job {job_id} failed: {message}");
                }
                Some(ref message) => warn!("yt-dlp job {job_id}: {message}"),
                None => {}
            }
            job.to_dto()
        };
        self.emit_progress(&dto);
    }

    fn finish_cancelled(&self, job_id: &str) {
        let dto = {
            let mut jobs = self.jobs.lock_safe();
            let Some(job) = jobs.iter_mut().find(|j| j.id == job_id) else {
                return;
            };
            job.state = DownloadJobState::Cancelled;
            job.speed_bytes_per_sec = None;
            job.eta_seconds = None;
            job.completed_at_ms = Some(unix_millis());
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
            let mut jobs = self.jobs.lock_safe();
            let Some(job) = jobs.iter_mut().find(|j| j.id == job_id) else {
                return;
            };
            job.state = DownloadJobState::Failed;
            job.error = Some(message.clone());
            job.speed_bytes_per_sec = None;
            job.eta_seconds = None;
            job.completed_at_ms = Some(unix_millis());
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
