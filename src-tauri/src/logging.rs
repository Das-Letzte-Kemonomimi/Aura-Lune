//! Bounded, low-wear crash and diagnostic logging for Aura-Lune.
//!
//! Guarantees:
//! - Hard disk caps: `2 MiB x 3` session logs (`6 MiB`) + `256 KiB x 5` crash logs (`1.28 MiB`).
//! - Real-time audio safety: `FileLogLayer` pushes via a bounded `try_send` channel and never blocks.
//! - Low SSD wear: single background writer thread with a `32 KiB` `BufWriter`, periodic `15s` flush,
//!   `2s` debounced flush for `WARN`/`ERROR`, no per-line `fsync`, and consecutive duplicate collapsing.
//! - Privacy: secrets, bearer/auth tokens, cookies, and OS home directory usernames are redacted.

use audio_engine::sync::LockExt;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::fmt::Write as FmtWrite;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tracing::field::{Field, Visit};
use tracing::{Event, Level, Subscriber};
use tracing_subscriber::layer::{Context, SubscriberExt};
use tracing_subscriber::reload;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer, Registry};

pub const MAX_LOG_FILE_BYTES: u64 = 2 * 1024 * 1024;
pub const MAX_LOG_FILES: usize = 3;
pub const MAX_CRASH_FILE_BYTES: usize = 256 * 1024;
pub const MAX_CRASH_FILES: usize = 5;
pub const MAX_TOTAL_LOG_BYTES: u64 =
    (MAX_LOG_FILE_BYTES * MAX_LOG_FILES as u64) + (MAX_CRASH_FILE_BYTES * MAX_CRASH_FILES) as u64;

pub const LOG_CHANNEL_CAPACITY: usize = 512;
pub const WRITE_BUFFER_BYTES: usize = 32 * 1024;
pub const CLIPBOARD_REPORT_MAX_BYTES: usize = 16 * 1024;

const PERIODIC_FLUSH_INTERVAL: Duration = Duration::from_secs(15);
const URGENT_FLUSH_DELAY: Duration = Duration::from_secs(2);
const FLUSH_TIMEOUT: Duration = Duration::from_secs(1);
const PANIC_FLUSH_TIMEOUT: Duration = Duration::from_millis(500);
const ACTIVE_LOG_FILENAME: &str = "auralune.log";
const CRASH_LATEST_FILENAME: &str = "crash-latest.log";
const TRUNCATION_NOTICE: &str =
    "\n... [truncated for clipboard - use \"Export Log File\" for full logs]\n";

pub const DEFAULT_LOG_FILTER: &str = "auralune_desktop=info,audio_engine=info,storage=info,metadata=info,dsp_core=info,dsp_rubberband=info,dsp_soundtouch=info,dsp_stem=info,desktop_integration=info,domain=info,warn";
pub const VERBOSE_LOG_FILTER: &str = "auralune_desktop=debug,audio_engine=debug,storage=debug,metadata=debug,dsp_core=debug,dsp_rubberband=debug,dsp_soundtouch=debug,dsp_stem=debug,desktop_integration=debug,domain=debug,info";

const SECRET_KEYS: &[&str] = &[
    "access_token",
    "refresh_token",
    "session_key",
    "client_secret",
    "api_key",
    "apikey",
    "password",
    "passwd",
    "secret",
    "token",
];

const HEADER_SECRET_NAMES: &[&str] = &["authorization", "set-cookie", "cookie"];

#[derive(Debug, Clone)]
pub struct LogConfig {
    pub max_file_bytes: u64,
    pub max_files: usize,
    pub max_crash_file_bytes: usize,
    pub max_crash_files: usize,
    pub channel_capacity: usize,
    pub write_buffer_bytes: usize,
}

impl Default for LogConfig {
    fn default() -> Self {
        Self {
            max_file_bytes: MAX_LOG_FILE_BYTES,
            max_files: MAX_LOG_FILES,
            max_crash_file_bytes: MAX_CRASH_FILE_BYTES,
            max_crash_files: MAX_CRASH_FILES,
            channel_capacity: LOG_CHANNEL_CAPACITY,
            write_buffer_bytes: WRITE_BUFFER_BYTES,
        }
    }
}

impl LogConfig {
    pub fn max_total_bytes(&self) -> u64 {
        (self.max_file_bytes * self.max_files as u64)
            + (self.max_crash_file_bytes * self.max_crash_files) as u64
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogStatusDto {
    pub log_dir: String,
    pub total_bytes: u64,
    pub max_total_bytes: u64,
    pub session_file_count: usize,
    pub crash_file_count: usize,
    pub has_recent_crash: bool,
    pub verbose_enabled: bool,
    pub dropped_count: u64,
}

#[derive(Debug, Clone, Default)]
pub struct DiagnosticHeader {
    pub app_version: String,
    pub build_channel: String,
    pub commit_short: String,
    pub os_arch: String,
    pub audio_backend: String,
    pub gstreamer_version: String,
    pub engine_summary: String,
    pub verbose_enabled: bool,
    pub log_dir: String,
    pub total_bytes: u64,
    pub max_total_bytes: u64,
    pub dropped_count: u64,
}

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

/// Why the log files or the log filter could not be changed.
#[derive(Debug, thiserror::Error)]
pub enum LoggingError {
    #[error("Logging runtime is not initialized")]
    NotInitialized,
    #[error("Log writer thread is not running")]
    WriterStopped,
    #[error("Timed out while clearing active log file")]
    ClearTimedOut,
    #[error("Log filter reload handle is unavailable")]
    FilterUnavailable,
    #[error("Failed to update log filter: {0}")]
    Filter(String),
    #[error("Failed to {action}: {source}")]
    Io {
        action: &'static str,
        source: io::Error,
    },
}

impl LoggingError {
    fn io(action: &'static str) -> impl FnOnce(io::Error) -> Self {
        move |source| Self::Io { action, source }
    }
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
    writer: Option<BufWriter<File>>,
    current_size: u64,
    dirty: bool,
    last_flush: Instant,
    urgent_deadline: Option<Instant>,
    last_key: Option<(&'static str, String, String)>,
    repeat_count: u64,
}

impl WriterState {
    fn new(dir: PathBuf, config: LogConfig) -> Self {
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
        if let Some(writer) = self.writer.as_mut() {
            if writer.write_all(bytes).is_ok() {
                self.current_size = self.current_size.saturating_add(bytes.len() as u64);
                self.dirty = true;
            }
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

    fn clear(&mut self) -> Result<(), LoggingError> {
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

struct EventMessageVisitor {
    message: Option<String>,
    fields: String,
}

impl EventMessageVisitor {
    fn new() -> Self {
        Self {
            message: None,
            fields: String::new(),
        }
    }

    fn push_field(&mut self, name: &str, value: String) {
        if name == "message" {
            self.message = Some(value);
            return;
        }
        if !self.fields.is_empty() {
            self.fields.push(' ');
        }
        let _ = write!(self.fields, "{name}={value}");
    }

    fn finish(self) -> String {
        match (self.message, self.fields.is_empty()) {
            (Some(msg), true) => msg,
            (Some(msg), false) => format!("{msg} | {}", self.fields),
            (None, false) => self.fields,
            (None, true) => String::new(),
        }
    }
}

impl Visit for EventMessageVisitor {
    fn record_str(&mut self, field: &Field, value: &str) {
        self.push_field(field.name(), value.to_string());
    }

    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        self.push_field(field.name(), format!("{value:?}"));
    }
}

struct FileLogLayer {
    writer: Arc<LogWriterHandle>,
}

impl<S: Subscriber> Layer<S> for FileLogLayer {
    fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
        let meta = event.metadata();
        let level = match *meta.level() {
            Level::ERROR => "ERROR",
            Level::WARN => "WARN",
            Level::INFO => "INFO",
            Level::DEBUG => "DEBUG",
            Level::TRACE => "TRACE",
        };
        let mut visitor = EventMessageVisitor::new();
        event.record(&mut visitor);
        let message = visitor.finish();
        self.writer
            .try_log(level, meta.target().to_string(), message);
    }
}

struct LoggingRuntime {
    log_dir: Option<PathBuf>,
    writer: Option<Arc<LogWriterHandle>>,
    reload_handle: Option<reload::Handle<EnvFilter, Registry>>,
    verbose_enabled: AtomicBool,
}

static RUNTIME: OnceLock<LoggingRuntime> = OnceLock::new();

fn default_env_filter() -> EnvFilter {
    EnvFilter::try_from_default_env()
        .or_else(|_| EnvFilter::try_new(DEFAULT_LOG_FILTER))
        .unwrap_or_else(|_| EnvFilter::new("warn"))
}

/// Initializes the global tracing subscriber, rotating file logger, and panic hook.
/// Falls back gracefully to stderr-only logging if the log directory cannot be created.
pub fn init_logging() {
    if RUNTIME.get().is_some() {
        return;
    }

    let (filter_layer, reload_handle) = reload::Layer::new(default_env_filter());
    let log_dir = crate::platform::paths::log_dir();
    let config = LogConfig::default();

    let writer =
        log_dir
            .as_ref()
            .and_then(|dir| match LogWriterHandle::spawn(dir.clone(), config) {
                Ok(handle) => Some(Arc::new(handle)),
                Err(err) => {
                    eprintln!("Auralune: failed to initialize file logger: {err}");
                    None
                }
            });

    let stderr_layer = tracing_subscriber::fmt::layer()
        .with_writer(io::stderr)
        .with_ansi(true);

    let file_layer = writer.as_ref().map(|w| FileLogLayer {
        writer: Arc::clone(w),
    });

    let _ = tracing_subscriber::registry()
        .with(filter_layer)
        .with(stderr_layer)
        .with(file_layer)
        .try_init();

    let _ = RUNTIME.set(LoggingRuntime {
        log_dir: log_dir.clone(),
        writer,
        reload_handle: Some(reload_handle),
        verbose_enabled: AtomicBool::new(false),
    });

    if let Some(dir) = log_dir {
        install_panic_hook(dir, LogConfig::default());
    }

    tracing::info!(
        "Auralune v{} starting ({}/{})",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH
    );
}

fn install_panic_hook(log_dir: PathBuf, config: LogConfig) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "non-string panic payload".to_string()
        };
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown".to_string());
        let thread = std::thread::current();
        let thread_name = thread.name().unwrap_or("unnamed");
        let timestamp = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let backtrace = std::backtrace::Backtrace::force_capture();

        let report = format!(
            "=== Auralune Panic Report ===\n\
             Timestamp: {timestamp}\n\
             Version:   {}\n\
             OS/Arch:   {}/{}\n\
             Thread:    {thread_name}\n\
             Location:  {location}\n\
             Message:   {payload}\n\n\
             Backtrace:\n{backtrace}\n",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH,
        );

        let _ = write_crash_report(&log_dir, &config, &report);
        flush_with_timeout(PANIC_FLUSH_TIMEOUT);
        previous(info);
    }));
}

fn flush_with_timeout(timeout: Duration) {
    if let Some(runtime) = RUNTIME.get() {
        if let Some(writer) = runtime.writer.as_ref() {
            writer.flush(timeout);
        }
    }
}

pub fn flush() {
    flush_with_timeout(FLUSH_TIMEOUT);
}

pub fn flush_and_shutdown() {
    if let Some(runtime) = RUNTIME.get() {
        if let Some(writer) = runtime.writer.as_ref() {
            writer.shutdown(FLUSH_TIMEOUT);
        }
    }
}

pub fn set_verbose_logging(enabled: bool) -> Result<bool, LoggingError> {
    let runtime = RUNTIME.get().ok_or(LoggingError::NotInitialized)?;
    let reload = runtime
        .reload_handle
        .as_ref()
        .ok_or(LoggingError::FilterUnavailable)?;
    let filter_str = if enabled {
        VERBOSE_LOG_FILTER
    } else {
        DEFAULT_LOG_FILTER
    };
    let next_filter =
        EnvFilter::try_new(filter_str).map_err(|e| LoggingError::Filter(e.to_string()))?;
    reload
        .reload(next_filter)
        .map_err(|e| LoggingError::Filter(e.to_string()))?;
    runtime.verbose_enabled.store(enabled, Ordering::Relaxed);
    tracing::info!(
        "Verbose session logging {}",
        if enabled { "enabled" } else { "disabled" }
    );
    Ok(enabled)
}

pub fn is_verbose_enabled() -> bool {
    RUNTIME
        .get()
        .is_some_and(|r| r.verbose_enabled.load(Ordering::Relaxed))
}

pub fn log_status() -> LogStatusDto {
    flush();
    let config = LogConfig::default();
    let Some(runtime) = RUNTIME.get() else {
        return LogStatusDto {
            log_dir: String::new(),
            total_bytes: 0,
            max_total_bytes: config.max_total_bytes(),
            session_file_count: 0,
            crash_file_count: 0,
            has_recent_crash: false,
            verbose_enabled: false,
            dropped_count: 0,
        };
    };
    let dropped = runtime
        .writer
        .as_ref()
        .map(|w| w.dropped_count())
        .unwrap_or(0);
    let verbose = runtime.verbose_enabled.load(Ordering::Relaxed);
    match runtime.log_dir.as_deref() {
        Some(dir) => log_status_in_dir(dir, &config, verbose, dropped),
        None => LogStatusDto {
            log_dir: String::new(),
            total_bytes: 0,
            max_total_bytes: config.max_total_bytes(),
            session_file_count: 0,
            crash_file_count: 0,
            has_recent_crash: false,
            verbose_enabled: verbose,
            dropped_count: dropped,
        },
    }
}

pub fn log_status_in_dir(
    dir: &Path,
    config: &LogConfig,
    verbose_enabled: bool,
    dropped_count: u64,
) -> LogStatusDto {
    let mut total_bytes = 0u64;
    let mut session_file_count = 0usize;
    let mut crash_file_count = 0usize;
    let mut has_recent_crash = false;

    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            let is_session = is_session_log_file(&name_str);
            let is_crash = is_crash_log_file(&name_str);
            if !is_session && !is_crash {
                continue;
            }
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    total_bytes = total_bytes.saturating_add(meta.len());
                    if is_session {
                        session_file_count += 1;
                    }
                    if is_crash {
                        crash_file_count += 1;
                        if name_str == CRASH_LATEST_FILENAME && meta.len() > 0 {
                            has_recent_crash = true;
                        }
                    }
                }
            }
        }
    }

    LogStatusDto {
        log_dir: dir.to_string_lossy().into_owned(),
        total_bytes,
        max_total_bytes: config.max_total_bytes(),
        session_file_count,
        crash_file_count,
        has_recent_crash,
        verbose_enabled,
        dropped_count,
    }
}

pub fn clear_logs() -> Result<(), LoggingError> {
    let runtime = RUNTIME.get().ok_or(LoggingError::NotInitialized)?;
    let Some(dir) = runtime.log_dir.as_deref() else {
        return Ok(());
    };
    let config = LogConfig::default();
    clear_logs_in_dir(dir, &config, runtime.writer.as_deref())
}

pub fn clear_logs_in_dir(
    dir: &Path,
    _config: &LogConfig,
    writer: Option<&LogWriterHandle>,
) -> Result<(), LoggingError> {
    if let Some(handle) = writer {
        handle.clear(FLUSH_TIMEOUT)?;
    } else if dir.exists() {
        let entries = fs::read_dir(dir).map_err(LoggingError::io("read logs directory"))?;
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            if is_session_log_file(&name_str) || is_crash_log_file(&name_str) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    Ok(())
}

/// Writes a sanitized, size-capped crash report to `crash-latest.log` and a timestamped archive,
/// pruning older crash files so total crash files never exceed `config.max_crash_files`.
pub fn write_crash_report(
    dir: &Path,
    config: &LogConfig,
    raw_report: &str,
) -> Result<PathBuf, LoggingError> {
    fs::create_dir_all(dir).map_err(LoggingError::io("create logs directory"))?;
    let sanitized = sanitize_log_text(raw_report);
    let max_bytes = config.max_crash_file_bytes.max(128);
    let capped = truncate_utf8(&sanitized, max_bytes);

    let latest_path = dir.join(CRASH_LATEST_FILENAME);
    fs::write(&latest_path, capped.as_bytes())
        .map_err(LoggingError::io("write latest crash report"))?;

    let stamp = Utc::now().format("%Y%m%d-%H%M%S-%3f");
    let mut archive_path = dir.join(format!("crash-{stamp}.log"));
    let mut counter = 1u32;
    while archive_path.exists() {
        archive_path = dir.join(format!("crash-{stamp}-{counter}.log"));
        counter += 1;
    }
    fs::write(&archive_path, capped.as_bytes())
        .map_err(LoggingError::io("write archived crash report"))?;

    prune_crash_logs(dir, config.max_crash_files);
    Ok(latest_path)
}

pub fn build_diagnostic_report(header: &DiagnosticHeader, compact_for_clipboard: bool) -> String {
    flush();
    let config = LogConfig::default();
    let Some(runtime) = RUNTIME.get() else {
        return format_header_section(header);
    };
    let Some(dir) = runtime.log_dir.as_deref() else {
        return format_header_section(header);
    };
    build_diagnostic_report_in_dir(dir, &config, header, compact_for_clipboard)
}

pub fn build_diagnostic_report_in_dir(
    dir: &Path,
    config: &LogConfig,
    header: &DiagnosticHeader,
    compact_for_clipboard: bool,
) -> String {
    let header_block = format_header_section(header);
    let crash_block = read_file_tail(
        &dir.join(CRASH_LATEST_FILENAME),
        config.max_crash_file_bytes,
    )
    .filter(|s| !s.trim().is_empty())
    .map(|s| sanitize_log_text(&s));

    let active_max = if compact_for_clipboard {
        CLIPBOARD_REPORT_MAX_BYTES * 2
    } else {
        config.max_file_bytes as usize
    };
    let mut session_log = String::new();
    let active_text =
        read_file_tail(&dir.join(ACTIVE_LOG_FILENAME), active_max).unwrap_or_default();
    if !compact_for_clipboard && active_text.len() < (config.max_file_bytes as usize) / 2 {
        let prev_budget = (config.max_file_bytes as usize).saturating_sub(active_text.len());
        if let Some(prev) = read_file_tail(&rotated_log_path(dir, 1), prev_budget) {
            if !prev.trim().is_empty() {
                session_log.push_str("--- Previous session log (tail) ---\n");
                session_log.push_str(&prev);
                if !prev.ends_with('\n') {
                    session_log.push('\n');
                }
                session_log.push_str("--- Current session log ---\n");
            }
        }
    }
    session_log.push_str(&active_text);
    let session_log = sanitize_log_text(&session_log);

    if !compact_for_clipboard {
        let mut out = String::with_capacity(header_block.len() + session_log.len() + 256);
        out.push_str(&header_block);
        if let Some(crash) = crash_block {
            out.push_str("\n## Recent Crash Report\n");
            out.push_str(&crash);
            if !crash.ends_with('\n') {
                out.push('\n');
            }
        }
        out.push_str("\n## Recent Session Logs\n");
        if session_log.trim().is_empty() {
            out.push_str("(no session log entries yet)\n");
        } else {
            out.push_str(&session_log);
            if !session_log.ends_with('\n') {
                out.push('\n');
            }
        }
        return out;
    }

    // Compact mode for clipboard (Discord / GitHub issues): strictly <= CLIPBOARD_REPORT_MAX_BYTES.
    let mut out = truncate_utf8(&header_block, CLIPBOARD_REPORT_MAX_BYTES / 2).to_string();
    let mut truncated = out.len() < header_block.len();

    if let Some(crash) = crash_block {
        let section_title = "\n## Recent Crash Report\n";
        let remaining = CLIPBOARD_REPORT_MAX_BYTES
            .saturating_sub(out.len())
            .saturating_sub(TRUNCATION_NOTICE.len());
        if remaining > section_title.len() + 64 {
            let crash_budget = remaining.min(CLIPBOARD_REPORT_MAX_BYTES / 3);
            let slice = truncate_utf8(&crash, crash_budget.saturating_sub(section_title.len()));
            if slice.len() < crash.len() {
                truncated = true;
            }
            out.push_str(section_title);
            out.push_str(slice);
            if !slice.ends_with('\n') {
                out.push('\n');
            }
        } else {
            truncated = true;
        }
    }

    let logs_title = "\n## Recent Session Logs\n";
    let reserve = if truncated {
        TRUNCATION_NOTICE.len()
    } else {
        0
    };
    let remaining = CLIPBOARD_REPORT_MAX_BYTES
        .saturating_sub(out.len())
        .saturating_sub(logs_title.len())
        .saturating_sub(reserve);

    if remaining > 32 {
        out.push_str(logs_title);
        if session_log.trim().is_empty() {
            let empty_msg = "(no session log entries yet)\n";
            if empty_msg.len() <= remaining {
                out.push_str(empty_msg);
            }
        } else if session_log.len() <= remaining {
            out.push_str(&session_log);
            if !session_log.ends_with('\n') {
                out.push('\n');
            }
        } else {
            truncated = true;
            let notice_reserve = TRUNCATION_NOTICE.len().saturating_sub(reserve);
            let tail_budget = remaining.saturating_sub(notice_reserve);
            let tail = tail_utf8_lines(&session_log, tail_budget);
            out.push_str(tail);
            if !tail.is_empty() && !tail.ends_with('\n') {
                out.push('\n');
            }
        }
    } else if !session_log.trim().is_empty() {
        truncated = true;
    }

    if truncated && out.len() + TRUNCATION_NOTICE.len() <= CLIPBOARD_REPORT_MAX_BYTES {
        out.push_str(TRUNCATION_NOTICE);
    }
    if out.len() > CLIPBOARD_REPORT_MAX_BYTES {
        let end = floor_char_boundary(&out, CLIPBOARD_REPORT_MAX_BYTES);
        out.truncate(end);
    }
    out
}

fn format_header_section(header: &DiagnosticHeader) -> String {
    let timestamp = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let sanitized_dir = sanitize_log_text(&header.log_dir);
    format!(
        "=== Aura-Lune Diagnostic Report ===\n\
         Generated:   {timestamp}\n\
         Version:     {} ({} / {})\n\
         OS/Arch:     {}\n\
         Audio:       {}\n\
         GStreamer:   {}\n\
         Engine:      {}\n\
         Verbose:     {}\n\
         Log Dir:     {}\n\
         Log Usage:   {} / {} bytes (dropped: {})\n",
        header.app_version,
        header.build_channel,
        header.commit_short,
        header.os_arch,
        header.audio_backend,
        header.gstreamer_version,
        header.engine_summary,
        header.verbose_enabled,
        sanitized_dir,
        header.total_bytes,
        header.max_total_bytes,
        header.dropped_count,
    )
}

/// Redacts common secret values, auth/cookie headers, and OS home directory usernames.
pub fn sanitize_log_text(input: &str) -> String {
    let mut text = mask_actual_home_dir(input);
    text = mask_generic_home_paths(&text);
    text = redact_bearer_tokens(&text);
    text = redact_header_values(&text);
    redact_secret_kv_pairs(&text)
}

fn mask_actual_home_dir(input: &str) -> String {
    let Some(home) = crate::platform::paths::home_dir() else {
        return input.to_string();
    };
    let home_str = home.to_string_lossy();
    let trimmed = home_str.trim_end_matches(['/', '\\']);
    if trimmed.is_empty() {
        return input.to_string();
    }
    let mut out = input.to_string();
    if trimmed.contains('\\') || (trimmed.len() >= 3 && trimmed.as_bytes()[1] == b':') {
        let drive = &trimmed[..2];
        let win_replacement = format!(r"{drive}\Users\<USER>");
        let slash_home = trimmed.replace('\\', "/");
        let slash_replacement = format!("{drive}/Users/<USER>");
        out = replace_ascii_case_insensitive(&out, trimmed, &win_replacement);
        out = replace_ascii_case_insensitive(&out, &slash_home, &slash_replacement);
    } else if trimmed.starts_with("/Users/") {
        out = out.replace(trimmed, "/Users/<USER>");
    } else {
        out = out.replace(trimmed, "/home/<USER>");
    }
    out
}

fn mask_generic_home_paths(input: &str) -> String {
    let mut out = input.to_string();
    for (prefix, end_chars) in [
        (
            "/home/",
            &[
                '/', '\\', ' ', '\t', '\n', '\r', '"', '\'', ',', ';', ')', ']',
            ][..],
        ),
        (
            "/Users/",
            &[
                '/', '\\', ' ', '\t', '\n', '\r', '"', '\'', ',', ';', ')', ']',
            ][..],
        ),
        (
            r":\Users\",
            &[
                '\\', '/', ' ', '\t', '\n', '\r', '"', '\'', ',', ';', ')', ']',
            ][..],
        ),
        (
            ":/Users/",
            &[
                '/', '\\', ' ', '\t', '\n', '\r', '"', '\'', ',', ';', ')', ']',
            ][..],
        ),
    ] {
        out = mask_path_segment_after(&out, prefix, end_chars, "<USER>");
    }
    out
}

fn mask_path_segment_after(
    input: &str,
    prefix: &str,
    terminators: &[char],
    replacement: &str,
) -> String {
    let lower = input.to_ascii_lowercase();
    let lower_prefix = prefix.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0usize;

    while let Some(rel) = lower[cursor..].find(&lower_prefix) {
        let start = cursor + rel;
        let seg_start = start + prefix.len();
        out.push_str(&input[cursor..seg_start]);
        let seg_end = input[seg_start..]
            .find(|c: char| terminators.contains(&c))
            .map(|rel_end| seg_start + rel_end)
            .unwrap_or(input.len());
        let segment = &input[seg_start..seg_end];
        if !segment.is_empty() && segment != replacement {
            out.push_str(replacement);
        } else {
            out.push_str(segment);
        }
        cursor = seg_end;
    }
    out.push_str(&input[cursor..]);
    out
}

fn replace_ascii_case_insensitive(input: &str, needle: &str, replacement: &str) -> String {
    if needle.is_empty() {
        return input.to_string();
    }
    let lower_input = input.to_ascii_lowercase();
    let lower_needle = needle.to_ascii_lowercase();
    if lower_input.len() != input.len() {
        return input.replace(needle, replacement);
    }
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0usize;
    while let Some(rel) = lower_input[cursor..].find(&lower_needle) {
        let start = cursor + rel;
        out.push_str(&input[cursor..start]);
        out.push_str(replacement);
        cursor = start + lower_needle.len();
    }
    out.push_str(&input[cursor..]);
    out
}

fn redact_bearer_tokens(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    if lower.len() != input.len() {
        return input.to_string();
    }
    let needle = "bearer ";
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0usize;

    while let Some(rel) = lower[cursor..].find(needle) {
        let start = cursor + rel;
        let val_start = start + needle.len();
        let prev_ok = start == 0 || !input.as_bytes()[start - 1].is_ascii_alphanumeric();
        if !prev_ok {
            out.push_str(&input[cursor..val_start]);
            cursor = val_start;
            continue;
        }
        out.push_str(&input[cursor..val_start]);
        let val_end = input[val_start..]
            .find([' ', '\t', '\n', '\r', '"', '\'', ',', ';', '}'])
            .map(|r| val_start + r)
            .unwrap_or(input.len());
        if val_end > val_start {
            out.push_str("[REDACTED]");
        }
        cursor = val_end;
    }
    out.push_str(&input[cursor..]);
    out
}

fn redact_header_values(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut first = true;
    for line in input.split('\n') {
        if !first {
            out.push('\n');
        }
        first = false;
        let mut redacted_line = line.to_string();
        for header in HEADER_SECRET_NAMES {
            redacted_line = redact_header_on_line(&redacted_line, header);
        }
        out.push_str(&redacted_line);
    }
    out
}

fn redact_header_on_line(line: &str, header_name: &str) -> String {
    let lower = line.to_ascii_lowercase();
    if lower.len() != line.len() {
        return line.to_string();
    }
    let needle = format!("{header_name}:");
    let mut out = String::with_capacity(line.len());
    let mut cursor = 0usize;

    while let Some(rel) = lower[cursor..].find(&needle) {
        let start = cursor + rel;
        let prev_ok = start == 0
            || !matches!(line.as_bytes()[start - 1], b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_');
        let colon_end = start + needle.len();
        if !prev_ok {
            out.push_str(&line[cursor..colon_end]);
            cursor = colon_end;
            continue;
        }
        out.push_str(&line[cursor..colon_end]);
        let mut val_start = colon_end;
        while val_start < line.len() && line.as_bytes()[val_start] == b' ' {
            out.push(' ');
            val_start += 1;
        }
        let val_end = line[val_start..]
            .find(['\r', '\n'])
            .map(|r| val_start + r)
            .unwrap_or(line.len());
        if val_end > val_start {
            out.push_str("[REDACTED]");
        }
        cursor = val_end;
    }
    out.push_str(&line[cursor..]);
    out
}

fn redact_secret_kv_pairs(input: &str) -> String {
    let bytes = input.as_bytes();
    let lower = input.to_ascii_lowercase();
    if lower.len() != input.len() {
        return input.to_string();
    }
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0usize;

    while cursor < input.len() {
        let mut matched: Option<(usize, usize)> = None;
        for key in SECRET_KEYS {
            if let Some(rel) = lower[cursor..].find(key) {
                let start = cursor + rel;
                let end = start + key.len();
                let prev_ok = start == 0
                    || !matches!(bytes[start - 1], b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_');
                let mut pos = end;
                if prev_ok && pos < bytes.len() && matches!(bytes[pos], b'"' | b'\'') {
                    pos += 1;
                }
                while pos < bytes.len() && bytes[pos] == b' ' {
                    pos += 1;
                }
                if prev_ok && pos < bytes.len() && matches!(bytes[pos], b'=' | b':') {
                    let candidate = (start, pos + 1);
                    if matched.is_none_or(|best| candidate.0 < best.0) {
                        matched = Some(candidate);
                    }
                }
            }
        }

        let Some((_key_start, sep_end)) = matched else {
            out.push_str(&input[cursor..]);
            break;
        };

        out.push_str(&input[cursor..sep_end]);
        let mut val_start = sep_end;
        while val_start < bytes.len() && bytes[val_start] == b' ' {
            out.push(' ');
            val_start += 1;
        }
        let quote = if val_start < bytes.len() && matches!(bytes[val_start], b'"' | b'\'') {
            let q = bytes[val_start] as char;
            out.push(q);
            val_start += 1;
            Some(q)
        } else {
            None
        };
        let val_end = if let Some(q) = quote {
            input[val_start..]
                .find(q)
                .map(|r| val_start + r)
                .unwrap_or(input.len())
        } else {
            input[val_start..]
                .find([' ', '\t', '\n', '\r', '&', ',', '}', ']', ';', ')'])
                .map(|r| val_start + r)
                .unwrap_or(input.len())
        };
        if val_end > val_start {
            out.push_str("[REDACTED]");
        }
        cursor = val_end;
        if let Some(q) = quote {
            if cursor < bytes.len() && bytes[cursor] as char == q {
                out.push(q);
                cursor += 1;
            }
        }
    }

    out
}

fn rotated_log_path(dir: &Path, index: usize) -> PathBuf {
    dir.join(format!("auralune.{index}.log"))
}

fn is_session_log_file(name: &str) -> bool {
    if name == ACTIVE_LOG_FILENAME {
        return true;
    }
    session_log_index(name).is_some()
}

fn session_log_index(name: &str) -> Option<usize> {
    let rest = name.strip_prefix("auralune.")?;
    let num = rest.strip_suffix(".log")?;
    num.parse::<usize>().ok()
}

fn is_crash_log_file(name: &str) -> bool {
    name.starts_with("crash-") && name.ends_with(".log")
}

fn prune_session_logs(dir: &Path, max_files: usize) {
    let max_files = max_files.max(1);
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if let Some(idx) = session_log_index(&name_str) {
            if idx == 0 || idx >= max_files {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

fn prune_crash_logs(dir: &Path, max_crash_files: usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut archives: Vec<(std::time::SystemTime, String, PathBuf)> = Vec::new();
    let mut has_latest = false;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy().into_owned();
        if !is_crash_log_file(&name_str) {
            continue;
        }
        if name_str == CRASH_LATEST_FILENAME {
            has_latest = true;
            continue;
        }
        let modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(std::time::UNIX_EPOCH);
        archives.push((modified, name_str, entry.path()));
    }

    let max_archives = if has_latest {
        max_crash_files.saturating_sub(1)
    } else {
        max_crash_files
    };
    if archives.len() <= max_archives {
        return;
    }
    // Sort newest first by modification time, then filename (timestamp) as tiebreaker.
    archives.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    for (_, _, path) in archives.into_iter().skip(max_archives) {
        let _ = fs::remove_file(path);
    }
}

fn read_file_tail(path: &Path, max_bytes: usize) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    if len == 0 || max_bytes == 0 {
        return Some(String::new());
    }
    let to_read = (len as usize).min(max_bytes);
    if len as usize > to_read {
        let _ = file.seek(SeekFrom::End(-(to_read as i64)));
    }
    let mut buf = Vec::with_capacity(to_read);
    file.read_to_end(&mut buf).ok()?;
    let text = String::from_utf8_lossy(&buf).into_owned();
    if len as usize > to_read {
        if let Some(pos) = text.find('\n') {
            return Some(text[pos + 1..].to_string());
        }
    }
    Some(text)
}

fn floor_char_boundary(s: &str, mut index: usize) -> usize {
    if index >= s.len() {
        return s.len();
    }
    while index > 0 && !s.is_char_boundary(index) {
        index -= 1;
    }
    index
}

fn truncate_utf8(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    &s[..floor_char_boundary(s, max_bytes)]
}

fn tail_utf8_lines(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let mut start = s.len().saturating_sub(max_bytes);
    while start < s.len() && !s.is_char_boundary(start) {
        start += 1;
    }
    let tail = &s[start..];
    if let Some(nl) = tail.find('\n') {
        if nl + 1 < tail.len() {
            return &tail[nl + 1..];
        }
    }
    tail
}

/// Helper used by tests to inspect the exact session log filenames present in a directory.
pub fn list_session_log_files(dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| is_session_log_file(&e.file_name().to_string_lossy()))
        .map(|e| e.path())
        .collect();
    files.sort();
    files
}

/// Helper used by tests to inspect the exact crash log filenames present in a directory.
pub fn list_crash_log_files(dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| is_crash_log_file(&e.file_name().to_string_lossy()))
        .map(|e| e.path())
        .collect();
    files.sort();
    files
}

/// Bounded in-memory fixed-window rate limiter used by the frontend error IPC command.
pub struct RateLimiter {
    window: Duration,
    max_per_window: u32,
    state: Mutex<(Instant, u32)>,
}

impl RateLimiter {
    pub fn new(max_per_window: u32, window: Duration) -> Self {
        Self {
            window,
            max_per_window,
            state: Mutex::new((Instant::now(), 0)),
        }
    }

    pub fn allow(&self) -> bool {
        let mut guard = self.state.lock_safe();
        let now = Instant::now();
        if now.saturating_duration_since(guard.0) >= self.window {
            *guard = (now, 1);
            return true;
        }
        if guard.1 >= self.max_per_window {
            return false;
        }
        guard.1 += 1;
        true
    }
}
