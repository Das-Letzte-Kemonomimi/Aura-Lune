//! The background thread that owns the active log file.

use super::*;

const PERIODIC_FLUSH_INTERVAL: Duration = Duration::from_secs(15);

const URGENT_FLUSH_DELAY: Duration = Duration::from_secs(2);

pub(super) const FLUSH_TIMEOUT: Duration = Duration::from_secs(1);

enum LogCommand {
    Entry {
        timestamp: String,
        level: &'static str,
        target: String,
        message: String,
    },
    Flush(mpsc::SyncSender<()>),
    Clear(mpsc::SyncSender<Result<(), LoggingError>>),
    Shutdown(mpsc::SyncSender<()>),
}

pub struct LogWriterHandle {
    tx: mpsc::SyncSender<LogCommand>,
    pub(super) dropped_count: Arc<AtomicU64>,
    thread: Mutex<Option<JoinHandle<()>>>,
}

impl LogWriterHandle {
    pub fn spawn(dir: PathBuf, config: LogConfig) -> Result<Self, io::Error> {
        fs::create_dir_all(&dir)?;
        prune_session_logs(&dir, config.max_files);
        prune_crash_logs(&dir, config.max_crash_files);

        let capacity = config.channel_capacity.max(1);
        let (tx, rx) = mpsc::sync_channel::<LogCommand>(capacity);
        let dropped_count = Arc::new(AtomicU64::new(0));
        let worker_dropped = Arc::clone(&dropped_count);

        let thread = std::thread::Builder::new()
            .name("auralune-log-writer".into())
            .spawn(move || writer_loop(dir, config, rx, worker_dropped))?;

        Ok(Self {
            tx,
            dropped_count,
            thread: Mutex::new(Some(thread)),
        })
    }

    pub fn try_log(&self, level: &'static str, target: String, message: String) {
        let timestamp = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let cmd = LogCommand::Entry {
            timestamp,
            level,
            target,
            message,
        };
        match self.tx.try_send(cmd) {
            Ok(()) => {}
            Err(mpsc::TrySendError::Full(_)) => {
                self.dropped_count.fetch_add(1, Ordering::Relaxed);
            }
            Err(mpsc::TrySendError::Disconnected(_)) => {}
        }
    }

    pub fn dropped_count(&self) -> u64 {
        self.dropped_count.load(Ordering::Relaxed)
    }

    pub fn flush(&self, timeout: Duration) {
        let (ack_tx, ack_rx) = mpsc::sync_channel(1);
        if self.tx.send(LogCommand::Flush(ack_tx)).is_ok() {
            let _ = ack_rx.recv_timeout(timeout);
        }
    }

    pub fn clear(&self, timeout: Duration) -> Result<(), LoggingError> {
        let (ack_tx, ack_rx) = mpsc::sync_channel(1);
        self.tx
            .send(LogCommand::Clear(ack_tx))
            .map_err(|_| LoggingError::WriterStopped)?;
        ack_rx
            .recv_timeout(timeout)
            .map_err(|_| LoggingError::ClearTimedOut)?
    }

    pub fn shutdown(&self, timeout: Duration) {
        let (ack_tx, ack_rx) = mpsc::sync_channel(1);
        if self.tx.send(LogCommand::Shutdown(ack_tx)).is_ok() {
            let _ = ack_rx.recv_timeout(timeout);
        }
        {
            let mut slot = self.thread.lock_safe();
            if let Some(handle) = slot.take() {
                let _ = handle.join();
            }
        }
    }
}

struct WriterState {
    dir: PathBuf,
    config: LogConfig,
    pub(super) writer: Option<BufWriter<File>>,
    current_size: u64,
    dirty: bool,
    last_flush: Instant,
    urgent_deadline: Option<Instant>,
    last_key: Option<(&'static str, String, String)>,
    repeat_count: u64,
}

impl WriterState {
    pub(super) fn new(dir: PathBuf, config: LogConfig) -> Self {
        let mut state = Self {
            dir,
            config,
            writer: None,
            current_size: 0,
            dirty: false,
            last_flush: Instant::now(),
            urgent_deadline: None,
            last_key: None,
            repeat_count: 0,
        };
        state.open_active_file(false);
        state
    }

    fn active_path(&self) -> PathBuf {
        self.dir.join(ACTIVE_LOG_FILENAME)
    }

    fn open_active_file(&mut self, truncate: bool) {
        let _ = fs::create_dir_all(&self.dir);
        let path = self.active_path();
        let mut opts = OpenOptions::new();
        opts.create(true).write(true);
        if truncate {
            opts.truncate(true);
        } else {
            opts.append(true);
        }
        match opts.open(&path) {
            Ok(file) => {
                self.current_size = if truncate {
                    0
                } else {
                    file.metadata().map(|m| m.len()).unwrap_or(0)
                };
                self.writer = Some(BufWriter::with_capacity(
                    self.config.write_buffer_bytes.max(1024),
                    file,
                ));
            }
            Err(_) => {
                self.writer = None;
                self.current_size = 0;
            }
        }
    }

    fn flush_repeat_summary(&mut self) {
        if self.repeat_count == 0 {
            return;
        }
        let count = self.repeat_count;
        self.repeat_count = 0;
        let line = format!("... (repeated {count} times)\n");
        self.write_raw_line(&line);
    }

    fn rotate(&mut self) {
        self.flush_buffer();
        self.writer = None;
        let max_files = self.config.max_files.max(1);
        if max_files == 1 {
            self.open_active_file(true);
            return;
        }
        let oldest = rotated_log_path(&self.dir, max_files - 1);
        let _ = fs::remove_file(oldest);

        for idx in (1..max_files - 1).rev() {
            let src = rotated_log_path(&self.dir, idx);
            let dst = rotated_log_path(&self.dir, idx + 1);
            if src.exists() {
                let _ = fs::rename(src, dst);
            }
        }
        let active = self.active_path();
        if active.exists() {
            let _ = fs::rename(&active, rotated_log_path(&self.dir, 1));
        }
        self.open_active_file(true);
    }

    fn write_raw_line(&mut self, line: &str) {
        let max_bytes = self.config.max_file_bytes.max(64);
        let clamped_owned;
        let bytes = if (line.len() as u64) > max_bytes {
            let budget = (max_bytes as usize).saturating_sub(1);
            let end = floor_char_boundary(line, budget);
            clamped_owned = format!("{}\n", &line[..end]);
            clamped_owned.as_bytes()
        } else {
            line.as_bytes()
        };

        if self.writer.is_none() {
            self.open_active_file(false);
        }
        if self.current_size > 0 && self.current_size.saturating_add(bytes.len() as u64) > max_bytes
        {
            self.rotate();
        }
        if let Some(writer) = self.writer.as_mut()
            && writer.write_all(bytes).is_ok()
        {
            self.current_size = self.current_size.saturating_add(bytes.len() as u64);
            self.dirty = true;
        }
    }

    fn write_entry(
        &mut self,
        timestamp: String,
        level: &'static str,
        target: String,
        message: String,
        dropped_count: &AtomicU64,
    ) {
        let dropped = dropped_count.swap(0, Ordering::AcqRel);
        let sanitized_msg = sanitize_log_text(&message);
        let sanitized_target = sanitize_log_text(&target);

        let key = (level, sanitized_target.clone(), sanitized_msg.clone());
        if dropped == 0 && self.last_key.as_ref() == Some(&key) {
            self.repeat_count = self.repeat_count.saturating_add(1);
            self.mark_urgency(level);
            return;
        }

        self.flush_repeat_summary();
        if dropped > 0 {
            let notice = format!(
                "{timestamp} WARN  [auralune::logging] Dropped {dropped} log entries under backpressure\n"
            );
            self.write_raw_line(&notice);
            self.mark_urgency("WARN");
        }

        let compact_msg = sanitized_msg.replace('\r', "");
        let line = format!("{timestamp} {level:<5} [{sanitized_target}] {compact_msg}\n");
        self.write_raw_line(&line);
        self.last_key = Some(key);
        self.mark_urgency(level);
    }

    fn mark_urgency(&mut self, level: &'static str) {
        if matches!(level, "WARN" | "ERROR") {
            let deadline = Instant::now() + URGENT_FLUSH_DELAY;
            self.urgent_deadline = Some(match self.urgent_deadline {
                Some(existing) if existing < deadline => existing,
                _ => deadline,
            });
        }
    }

    fn flush_buffer(&mut self) {
        if let Some(writer) = self.writer.as_mut() {
            let _ = writer.flush();
        }
        self.dirty = false;
        self.last_flush = Instant::now();
        self.urgent_deadline = None;
    }

    fn flush_all(&mut self) {
        self.flush_repeat_summary();
        self.flush_buffer();
    }

    pub(super) fn clear(&mut self) -> Result<(), LoggingError> {
        self.repeat_count = 0;
        self.last_key = None;
        self.dirty = false;
        self.urgent_deadline = None;
        self.writer = None;

        if self.dir.exists() {
            let entries =
                fs::read_dir(&self.dir).map_err(LoggingError::io("read logs directory"))?;
            for entry in entries.flatten() {
                let name = entry.file_name();
                let name_str = name.to_string_lossy();
                if is_session_log_file(&name_str) || is_crash_log_file(&name_str) {
                    let _ = fs::remove_file(entry.path());
                }
            }
        } else {
            fs::create_dir_all(&self.dir).map_err(LoggingError::io("create logs directory"))?;
        }
        self.open_active_file(true);
        Ok(())
    }

    fn next_timeout(&self) -> Duration {
        if !self.dirty && self.repeat_count == 0 {
            return PERIODIC_FLUSH_INTERVAL;
        }
        let now = Instant::now();
        let periodic_remaining = PERIODIC_FLUSH_INTERVAL
            .checked_sub(now.saturating_duration_since(self.last_flush))
            .unwrap_or(Duration::ZERO);
        match self.urgent_deadline {
            Some(deadline) => {
                let urgent_remaining = deadline.saturating_duration_since(now);
                periodic_remaining.min(urgent_remaining)
            }
            None => periodic_remaining,
        }
    }

    fn flush_if_due(&mut self) {
        if !self.dirty && self.repeat_count == 0 {
            return;
        }
        let now = Instant::now();
        let periodic_due =
            now.saturating_duration_since(self.last_flush) >= PERIODIC_FLUSH_INTERVAL;
        let urgent_due = self.urgent_deadline.is_some_and(|deadline| now >= deadline);
        if periodic_due || urgent_due {
            self.flush_all();
        }
    }
}

fn writer_loop(
    dir: PathBuf,
    config: LogConfig,
    rx: mpsc::Receiver<LogCommand>,
    dropped_count: Arc<AtomicU64>,
) {
    let mut state = WriterState::new(dir, config);
    loop {
        let timeout = state.next_timeout();
        match rx.recv_timeout(timeout) {
            Ok(LogCommand::Entry {
                timestamp,
                level,
                target,
                message,
            }) => {
                state.write_entry(timestamp, level, target, message, &dropped_count);
                state.flush_if_due();
            }
            Ok(LogCommand::Flush(ack)) => {
                state.flush_all();
                let _ = ack.send(());
            }
            Ok(LogCommand::Clear(ack)) => {
                let result = state.clear();
                let _ = ack.send(result);
            }
            Ok(LogCommand::Shutdown(ack)) => {
                state.flush_all();
                let _ = ack.send(());
                break;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                state.flush_if_due();
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                state.flush_all();
                break;
            }
        }
    }
}
