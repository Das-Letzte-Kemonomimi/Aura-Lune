//! The background thread that owns the active log file.

use super::*;

const PERIODIC_FLUSH_INTERVAL: Duration = Duration::from_secs(15);

const URGENT_FLUSH_DELAY: Duration = Duration::from_secs(2);

pub(super) const FLUSH_TIMEOUT: Duration = Duration::from_secs(1);

struct LogEntry {
    timestamp: String,
    level: &'static str,
    target: String,
    message: String,
}

enum LogCommand {
    Entry(LogEntry),
    Flush(mpsc::SyncSender<()>),
    Clear(mpsc::SyncSender<Result<(), LoggingError>>),
    Shutdown(mpsc::SyncSender<()>),
}

pub struct LogWriterHandle {
    tx: mpsc::SyncSender<LogCommand>,
    dropped_count: Arc<AtomicU64>,
    thread: Mutex<Option<JoinHandle<()>>>,
}

impl LogWriterHandle {
    pub fn spawn(dir: PathBuf, config: LogConfig) -> Result<Self, io::Error> {
        fs::create_dir_all(&dir)?;
        prune_session_logs(&dir, config.max_files);
        prune_crash_logs(&dir, config.max_crash_files);

        let (tx, rx) = mpsc::sync_channel(config.channel_capacity);
        let dropped_count = Arc::new(AtomicU64::new(0));
        let worker_dropped = Arc::clone(&dropped_count);

        let thread = std::thread::Builder::new()
            .name("auralune-log-writer".into())
            .spawn(move || writer_loop(WriterState::new(dir, config, worker_dropped), &rx))?;

        Ok(Self {
            tx,
            dropped_count,
            thread: Mutex::new(Some(thread)),
        })
    }

    pub fn try_log(&self, level: &'static str, target: String, message: String) {
        let entry = LogEntry {
            timestamp: Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
            level,
            target,
            message,
        };
        if let Err(mpsc::TrySendError::Full(_)) = self.tx.try_send(LogCommand::Entry(entry)) {
            self.dropped_count.fetch_add(1, Ordering::Relaxed);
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

    /// Deletes every session log and crash report, and starts an empty active file.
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
        if let Some(handle) = self.thread.lock_safe().take() {
            let _ = handle.join();
        }
    }
}

/// Level, target and message of an entry, without secrets.
type EntryKey = (&'static str, String, String);

struct WriterState {
    dir: PathBuf,
    config: LogConfig,
    dropped_count: Arc<AtomicU64>,
    file: Option<BufWriter<File>>,
    current_size: u64,
    dirty: bool,
    last_flush: Instant,
    urgent_deadline: Option<Instant>,
    last_key: Option<EntryKey>,
    repeat_count: u64,
}

impl WriterState {
    fn new(dir: PathBuf, config: LogConfig, dropped_count: Arc<AtomicU64>) -> Self {
        let mut state = Self {
            dir,
            config,
            dropped_count,
            file: None,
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

    fn open_active_file(&mut self, truncate: bool) {
        let _ = fs::create_dir_all(&self.dir);
        let file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(truncate)
            .append(!truncate)
            .open(session_log_path(&self.dir, 0))
            .ok();
        self.current_size = file
            .as_ref()
            .and_then(|file| file.metadata().ok())
            .map_or(0, |meta| meta.len());
        self.file = file.map(|file| BufWriter::with_capacity(self.config.write_buffer_bytes, file));
    }

    fn flush_repeat_summary(&mut self) {
        let count = std::mem::take(&mut self.repeat_count);
        if count > 0 {
            self.write_line(&format!("... (repeated {count} times)\n"));
        }
    }

    fn rotate(&mut self) {
        self.flush_buffer();
        self.file = None;
        let oldest = self.config.max_files - 1;
        let _ = fs::remove_file(session_log_path(&self.dir, oldest));
        for index in (0..oldest).rev() {
            let _ = fs::rename(
                session_log_path(&self.dir, index),
                session_log_path(&self.dir, index + 1),
            );
        }
        self.open_active_file(true);
    }

    fn write_line(&mut self, line: &str) {
        let max_bytes = self.config.max_file_bytes;
        let clamped;
        let line = if line.len() as u64 > max_bytes {
            clamped = format!("{}\n", truncate_utf8(line, max_bytes as usize - 1));
            &clamped
        } else {
            line
        };

        if self.file.is_none() {
            self.open_active_file(false);
        }
        if self.current_size > 0 && self.current_size + line.len() as u64 > max_bytes {
            self.rotate();
        }
        if let Some(file) = self.file.as_mut()
            && file.write_all(line.as_bytes()).is_ok()
        {
            self.current_size += line.len() as u64;
            self.dirty = true;
        }
    }

    fn write_entry(&mut self, entry: LogEntry) {
        let LogEntry {
            timestamp,
            level,
            target,
            message,
        } = entry;
        let key = (
            level,
            sanitize_log_text(&target),
            sanitize_log_text(&message),
        );
        let dropped = self.dropped_count.swap(0, Ordering::AcqRel);
        if dropped == 0 && self.last_key.as_ref() == Some(&key) {
            self.repeat_count += 1;
        } else {
            self.flush_repeat_summary();
            if dropped > 0 {
                self.write_line(&format!(
                    "{timestamp} WARN  [auralune::logging] Dropped {dropped} log entries under backpressure\n"
                ));
            }
            let (_, target, message) = &key;
            let message = message.replace('\r', "");
            self.write_line(&format!("{timestamp} {level:<5} [{target}] {message}\n"));
            self.last_key = Some(key);
        }
        // After the writes: a rotation in between resets the deadline.
        if dropped > 0 || matches!(level, "WARN" | "ERROR") {
            self.urgent_deadline
                .get_or_insert_with(|| Instant::now() + URGENT_FLUSH_DELAY);
        }
    }

    fn flush_buffer(&mut self) {
        if let Some(file) = self.file.as_mut() {
            let _ = file.flush();
        }
        self.dirty = false;
        self.last_flush = Instant::now();
        self.urgent_deadline = None;
    }

    fn flush_all(&mut self) {
        self.flush_repeat_summary();
        self.flush_buffer();
    }

    fn clear(&mut self) -> Result<(), LoggingError> {
        self.repeat_count = 0;
        self.last_key = None;
        self.dirty = false;
        self.urgent_deadline = None;
        self.file = None;

        remove_log_files(&self.dir).map_err(LoggingError::io("read logs directory"))?;
        fs::create_dir_all(&self.dir).map_err(LoggingError::io("create logs directory"))?;
        self.open_active_file(true);
        Ok(())
    }

    /// When the buffered lines have to be on the disk. `None` while there are none.
    fn flush_deadline(&self) -> Option<Instant> {
        if !self.dirty && self.repeat_count == 0 {
            return None;
        }
        let periodic = self.last_flush + PERIODIC_FLUSH_INTERVAL;
        Some(
            self.urgent_deadline
                .map_or(periodic, |urgent| urgent.min(periodic)),
        )
    }

    fn next_timeout(&self) -> Duration {
        self.flush_deadline()
            .map_or(PERIODIC_FLUSH_INTERVAL, |deadline| {
                deadline.saturating_duration_since(Instant::now())
            })
    }

    fn flush_if_due(&mut self) {
        if self
            .flush_deadline()
            .is_some_and(|deadline| Instant::now() >= deadline)
        {
            self.flush_all();
        }
    }
}

fn writer_loop(mut state: WriterState, rx: &mpsc::Receiver<LogCommand>) {
    loop {
        match rx.recv_timeout(state.next_timeout()) {
            Ok(LogCommand::Entry(entry)) => {
                state.write_entry(entry);
                state.flush_if_due();
            }
            Ok(LogCommand::Flush(ack)) => {
                state.flush_all();
                let _ = ack.send(());
            }
            Ok(LogCommand::Clear(ack)) => {
                let _ = ack.send(state.clear());
            }
            Ok(LogCommand::Shutdown(ack)) => {
                state.flush_all();
                let _ = ack.send(());
                break;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => state.flush_if_due(),
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                state.flush_all();
                break;
            }
        }
    }
}
