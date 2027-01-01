//! Runs one job's yt-dlp processes and records how it ended.

use super::import::{Delivery, StagedSong, staged_file};
use super::staging::{Staging, remove_abandoned, unreported_songs};
use super::*;
use crate::commands::integrations::search::youtube_cookies::CookieCopy;
use crate::commands::ytdlp_downloads::args::{ID_BYTES, STAGING_DEPTH, YtDlpDoneLine, skip_config};
use crate::commands::ytdlp_downloads::cover::CoverFetcher;
use std::collections::HashSet;
use tokio::io::Split;
use tokio::process::{Child, ChildStderr, ChildStdout, Command};
use tokio::task::JoinHandle;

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
    /// Songs are missing for this reason, and a run with the other player clients may get them.
    RunAgain(String),
}

/// What yt-dlp prints, read as bytes: one line that is not UTF-8 must not end the reading.
type OutputLines = Split<BufReader<ChildStdout>>;

impl From<YtDlpDoneLine> for StagedSong {
    fn from(done: YtDlpDoneLine) -> Self {
        let info = done.info.as_ref();
        Self {
            title: info.and_then(|info| info.track.clone().or_else(|| info.title.clone())),
            path: done.filepath,
            video_id: done.video_id,
            page_url: done.source_url,
            info: done.info,
            listed_entries: done.listed_entries,
        }
    }
}

fn may_work_with_default_clients(stderr_detail: &str) -> bool {
    let error = providers::youtube::classify_ytdlp_error(stderr_detail);
    providers::youtube::should_retry_with_default_client(&error)
}

/// Starts yt-dlp and reads both of its pipes, so that neither can fill up.
fn start(mut cmd: Command) -> std::io::Result<(Child, OutputLines, JoinHandle<StderrLog>)> {
    cmd.stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    crate::platform::env::lower_child_priority(&mut cmd);
    let mut child = cmd.spawn()?;
    let pipes = child.stdout.take().zip(child.stderr.take());
    let (stdout, stderr) = pipes.ok_or(std::io::ErrorKind::BrokenPipe)?;
    let lines = BufReader::new(stdout).split(b'\n');
    Ok((child, lines, tokio::spawn(read_stderr(stderr))))
}

async fn read_stderr(stderr: ChildStderr) -> StderrLog {
    let mut log = StderrLog::default();
    let mut lines = BufReader::new(stderr).split(b'\n');
    while let Ok(Some(raw)) = lines.next_segment().await {
        log.push(String::from_utf8_lossy(&raw).trim());
    }
    log
}

fn failure_message(exit_ok: bool, stderr_detail: &str, audio_fmt: &str, url: &str) -> String {
    let lower = stderr_detail.to_ascii_lowercase();
    // yt-dlp's words for a missing tool: a damaged file makes it mention ffprobe too.
    let tool_missing = [
        "ffmpeg not found",
        "ffprobe not found",
        "ffmpeg is not installed",
    ]
    .iter()
    .any(|wording| lower.contains(wording));
    if is_youtube_url(url) && stderr_detail.contains(REFUSED) {
        return "YouTube refused the download (HTTP 403). This is usually temporary, so try again in a few minutes.".to_string();
    }
    if stderr_detail.is_empty() {
        let nothing = "yt-dlp finished without downloading any audio.";
        let failed = "yt-dlp download failed.";
        if exit_ok { nothing } else { failed }.to_string()
    } else if !tool_missing || !needs_ffmpeg(audio_fmt, url) {
        format!("Download failed: {stderr_detail}")
    } else if is_youtube_url(url) {
        // YouTube audio needs ffmpeg whatever the format, so "Original" is no way out there.
        format!(
            "Saving the audio failed because ffmpeg is missing or unusable. Install ffmpeg from your package manager. ({stderr_detail})"
        )
    } else {
        format!(
            "Audio conversion to {} failed because ffmpeg is missing or unusable. Install ffmpeg from your package manager, or choose Original (no conversion). ({stderr_detail})",
            audio_fmt.to_uppercase()
        )
    }
}

impl YtDlpDownloadManager {
    pub(super) async fn run_job(&self, job_id: String, mut cancel_rx: watch::Receiver<bool>) {
        let job = self.with_job(&job_id, |job| {
            let JobRecord { dto, dest_dir, .. } = job;
            let (url, format) = (dto.url.clone(), dto.format.clone());
            (url, dest_dir.clone(), format, dto.is_playlist)
        });
        let Some((url, dest_dir, audio_fmt, is_list)) = job else {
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
                let message = format!("Failed to prepare the download folder: {e}");
                self.update_job(&job_id, |job| {
                    job.stop(DownloadJobState::Failed, Some(message));
                });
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
            .run_attempt(
                &job_id,
                &mut cancel_rx,
                &staging,
                &mut delivery,
                (1, is_list),
            )
            .await;
        if let Attempt::RunAgain(reason) = &outcome {
            warn!("Running yt-dlp job {job_id} again with other player clients: {reason}");
            outcome = self
                .run_attempt(
                    &job_id,
                    &mut cancel_rx,
                    &staging,
                    &mut delivery,
                    (2, !is_list),
                )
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

        self.update_job(&job_id, |job| match outcome {
            Attempt::Cancelled => job.stop(DownloadJobState::Cancelled, None),
            Attempt::Failed(message) => job.stop(DownloadJobState::Failed, Some(message)),
            Attempt::Exited { log, failure } => {
                job.finish_run(&log, failure);
                if let Some(message) = &job.dto.error {
                    warn!("yt-dlp job {job_id}: {message}");
                }
            }
            // The second run never asks for a third.
            Attempt::RunAgain(_) => {}
        });
    }

    /// This run's own copy of the YouTube sign-in cookies, while somebody is signed in.
    async fn copy_cookies(&self, url: &str) -> Option<CookieCopy> {
        if !is_youtube_url(url) {
            return None;
        }
        CookieCopy::of(self.youtube_cookies.as_ref()?).await
    }

    /// Runs yt-dlp once, in a folder of its own inside `staging`, with yt-dlp's default player
    /// clients or the one of playback: see [`DownloadArgsSpec::player_client_args`].
    async fn run_attempt(
        &self,
        job_id: &str,
        cancel_rx: &mut watch::Receiver<bool>,
        staging: &Staging,
        delivery: &mut Delivery,
        (attempt, use_fallback_client): (u32, bool),
    ) -> Attempt {
        // Anew for every attempt: the one before may have found out that the address is a list.
        let job = self.with_job(job_id, |job| {
            (job.dto.clone(), job.delivered_ids(), job.remaining_limit())
        });
        let Some((job, skip_ids, max_items)) = job else {
            return Attempt::Cancelled;
        };
        delivery.attempt_dir = match staging.attempt_dir(attempt) {
            Ok(dir) => dir,
            Err(e) => {
                return Attempt::Failed(format!("Failed to prepare the download folder: {e}"));
            }
        };
        delivery.reported.clear();
        // Next to the folder, where yt-dlp's own files are.
        let skip_file = delivery.attempt_dir.with_extension("conf");
        let skips = !skip_ids.is_empty();
        if skips && let Err(e) = tokio::fs::write(&skip_file, skip_config(&skip_ids)).await {
            return Attempt::Failed(format!("Failed to prepare the download folder: {e}"));
        }

        let cookies = self.copy_cookies(&job.url).await;
        let spec = DownloadArgsSpec {
            url: &job.url,
            output_template: &build_output_template(Some(&job.folder_structure)),
            audio_fmt: &job.format,
            bitrate: &job.bitrate,
            is_playlist: job.is_playlist,
            max_items,
            selected_indices: &job.selected_indices,
            cookies_path: cookies.as_ref().map(CookieCopy::path),
            use_fallback_client,
            skip_config: skips.then_some(skip_file.as_path()),
        };
        // A track needs a second run only if the first named a player client: see there.
        let named_client = spec.player_client_args().is_some();

        let mut cmd = (self.cmd_factory)();
        cmd.args(build_download_args(&spec))
            .current_dir(&delivery.attempt_dir);
        info!("Starting yt-dlp download job {job_id} for {}", job.url);
        let (mut child, mut lines, stderr) = match start(cmd) {
            Ok(started) => started,
            Err(e) => return Attempt::Failed(format!("Failed to start yt-dlp: {e}")),
        };

        let stopped = self
            .follow_output(job_id, delivery, cancel_rx, &mut lines)
            .await;
        if let Some(stopped) = stopped {
            let _ = child.kill().await;
            stderr.abort();
            self.take_last_songs(job_id, delivery, lines).await;
            return stopped;
        }

        let status = child.wait().await.ok();
        let log = stderr.await.unwrap_or_default();
        // One that was killed may have left its cookies or a file half written.
        let ended_by_itself = status.is_some_and(|status| status.code().is_some());
        if ended_by_itself && let Some(cookies) = cookies {
            cookies.keep_refreshed().await;
        }
        // Re-check cancel in case cancel raced with process exit.
        if *cancel_rx.borrow() {
            return Attempt::Cancelled;
        }
        if ended_by_itself {
            self.take_unreported_songs(job_id, delivery).await;
        }

        // yt-dlp ends with 101 when it reached the "max items".
        let exit_ok = status.is_some_and(|status| status.success() || status.code() == Some(101));
        let detail = log.detail();
        let (got_nothing, is_list) = self
            .with_job(job_id, |job| (!job.has_song(), job.dto.is_playlist))
            .unwrap_or_default();
        let other_client_may_help =
            got_nothing && named_client && may_work_with_default_clients(&detail);
        // Even with the same clients, new addresses may be accepted.
        let list_was_refused = is_list && is_youtube_url(&job.url) && log.has_refusal();
        if attempt == 1 && !exit_ok && (other_client_may_help || list_was_refused) {
            return Attempt::RunAgain(detail);
        }
        let failure = failure_message(exit_ok, &detail, &job.format, &job.url);
        Attempt::Exited { log, failure }
    }

    /// Takes in the songs that yt-dlp had finished before it was stopped.
    async fn take_last_songs(&self, job_id: &str, delivery: &mut Delivery, mut lines: OutputLines) {
        // For all lines together: part of yt-dlp may live on and keep writing them.
        let deadline = tokio::time::Instant::now() + DRAIN_TIMEOUT;
        let mut finished = Vec::new();
        while let Ok(Ok(Some(raw))) = tokio::time::timeout_at(deadline, lines.next_segment()).await
        {
            let line = parse_stdout_line(&String::from_utf8_lossy(&raw));
            if let Some(YtDlpStdoutLine::ItemDone(done)) = line {
                finished.push(StagedSong::from(done));
            }
        }
        delivery.covers.stop();
        for song in finished {
            self.take_song(job_id, delivery, song).await;
        }
    }

    /// Takes in the songs and the progress yt-dlp prints. Returns how the attempt ends if yt-dlp has
    /// to stop before it is through.
    async fn follow_output(
        &self,
        job_id: &str,
        delivery: &mut Delivery,
        cancel_rx: &mut watch::Receiver<bool>,
        lines: &mut OutputLines,
    ) -> Option<Attempt> {
        let deadline = tokio::time::Instant::now() + YTDLP_JOB_TIMEOUT;
        let mut last_emit: Option<Instant> = None;
        loop {
            let segment = tokio::select! {
                biased;
                Ok(_) = cancel_rx.wait_for(|cancelled| *cancelled) => {
                    return Some(Attempt::Cancelled);
                }
                () = tokio::time::sleep_until(deadline) => {
                    let message = "yt-dlp download timed out (60 min limit).";
                    return Some(Attempt::Failed(message.to_string()));
                }
                segment = lines.next_segment() => segment,
            };
            let Ok(Some(raw)) = segment else {
                return None;
            };
            match parse_stdout_line(&String::from_utf8_lossy(&raw)) {
                Some(YtDlpStdoutLine::Progress(progress)) => {
                    if last_emit.is_some_and(|last| last.elapsed() < PROGRESS_EMIT_INTERVAL) {
                        self.with_job(job_id, |job| job.apply_progress(&progress));
                        continue;
                    }
                    self.update_job(job_id, |job| job.apply_progress(&progress));
                }
                Some(YtDlpStdoutLine::ItemDone(done)) => {
                    self.take_song(job_id, delivery, StagedSong::from(done))
                        .await;
                }
                None => continue,
            }
            last_emit = Some(Instant::now());
        }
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
}
