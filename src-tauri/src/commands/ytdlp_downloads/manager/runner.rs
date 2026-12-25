//! Runs one yt-dlp process and records how it ended.

use super::*;

const YTDLP_JOB_TIMEOUT: Duration = Duration::from_secs(60 * 60);

const MAX_STDERR_LINES: usize = 40;

/// How one yt-dlp process ended, as far as the job is concerned.
enum Attempt {
    /// The job has its final state.
    Finished,
    /// Nothing was downloaded and yt-dlp's default player clients may do better.
    RetryWithDefaultClients,
}

impl YtDlpDownloadManager {
    pub(super) async fn run_job(&self, job_id: String, mut cancel_rx: watch::Receiver<bool>) {
        let start_time = SystemTime::now();
        let first = self
            .run_attempt(&job_id, &mut cancel_rx, start_time, false)
            .await;
        if matches!(first, Attempt::RetryWithDefaultClients) {
            info!("Retrying yt-dlp download job {job_id} with the default player clients");
            self.run_attempt(&job_id, &mut cancel_rx, start_time, true)
                .await;
        }
    }

    /// The YouTube sign-in cookie file, if there is one to pass along.
    async fn signed_in_cookies(&self) -> Option<PathBuf> {
        let path = self.youtube_cookies.as_ref()?;
        tokio::fs::metadata(path).await.ok()?;
        Some(path.clone())
    }

    async fn run_attempt(
        &self,
        job_id: &str,
        cancel_rx: &mut watch::Receiver<bool>,
        start_time: SystemTime,
        use_fallback_client: bool,
    ) -> Attempt {
        let snapshot = {
            let jobs = self.jobs.lock_safe();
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
            return Attempt::Finished;
        };

        let output_template = build_output_template(&dest_dir, Some(&folder_structure));
        let cookies = self.signed_in_cookies().await;
        let spec = DownloadArgsSpec {
            url: &url,
            output_template: &output_template,
            audio_fmt: &audio_fmt,
            bitrate: &bitrate,
            is_playlist,
            max_items,
            selected_indices: &selected_indices,
            cookies_path: cookies.as_deref(),
            use_fallback_client,
        };
        // Only a run that named a player client has another set of clients left to try.
        let can_retry = !use_fallback_client && spec.player_client_args().is_some();
        let cli_args = build_download_args(&spec);

        let mut cmd = (self.cmd_factory)();
        cmd.args(&cli_args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        crate::platform::env::lower_child_priority(&mut cmd);

        info!("Starting yt-dlp download job {job_id} for {url}");
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                self.finish_failed(job_id, format!("Failed to start yt-dlp: {e}"));
                return Attempt::Finished;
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
                        let mut guard = buf.lock_safe();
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
                                        job_id,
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
                self.finish_cancelled(job_id);
            } else {
                self.finish_failed(
                    job_id,
                    "yt-dlp download timed out (60 min limit).".to_string(),
                );
            }
            return Attempt::Finished;
        }

        let status = child.wait().await;
        if let Some(t) = stderr_task {
            let _ = t.await;
        }

        // Re-check cancel in case cancel raced with process exit.
        if *cancel_rx.borrow() {
            cleanup_part_files(&dest_dir, start_time).await;
            self.finish_cancelled(job_id);
            return Attempt::Finished;
        }

        let is_ok = status
            .as_ref()
            .is_ok_and(|s| s.success() || s.code() == Some(101));

        if is_ok && indexed_paths.is_empty() {
            let discovered = discover_recent_audio(&dest_dir, start_time).await;
            for path in discovered {
                let indexed = self.index_and_mark(&path, &audio_fmt, &url).await;
                indexed_paths.push(path.clone());
                self.record_item_done(job_id, None, &path, &audio_fmt, indexed);
            }
        }

        if !is_ok && indexed_paths.is_empty() {
            let detail = {
                let guard = stderr_lines.lock_safe();
                guard.join(" | ")
            };
            if can_retry
                && providers::youtube::should_retry_with_default_client(
                    &providers::youtube::classify_ytdlp_error(&detail),
                )
            {
                warn!("yt-dlp job {job_id} failed with the first player client: {detail}");
                return Attempt::RetryWithDefaultClients;
            }
            let msg = format_failure_message(&detail, &audio_fmt);
            error!("yt-dlp job {job_id} failed: {msg}");
            self.finish_failed(job_id, msg);
            return Attempt::Finished;
        }

        let dto = {
            let mut jobs = self.jobs.lock_safe();
            let Some(job) = jobs.iter_mut().find(|j| j.id == job_id) else {
                return Attempt::Finished;
            };
            job.state = DownloadJobState::Completed;
            job.percent = 100.0;
            job.speed_bytes_per_sec = None;
            job.eta_seconds = Some(0);
            job.completed_at_ms = Some(unix_millis());
            if job.total_items < job.completed_items {
                job.total_items = job.completed_items;
            }
            job.to_dto()
        };
        self.emit_progress(&dto);
        Attempt::Finished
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
            let mut jobs = self.jobs.lock_safe();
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
