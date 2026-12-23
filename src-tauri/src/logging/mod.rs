//! Bounded, low-wear crash and diagnostic logging for Aura-Lune.
//!
//! Guarantees:
//! - Hard disk caps: `2 MiB x 3` session logs (`6 MiB`) + `256 KiB x 5` crash logs (`1.28 MiB`).
//! - Real-time audio safety: `FileLogLayer` pushes via a bounded `try_send` channel and never blocks.
//! - Low SSD wear: single background writer thread with a `32 KiB` `BufWriter`, periodic `15s` flush,
//!   `2s` debounced flush for `WARN`/`ERROR`, no per-line `fsync`, and consecutive duplicate collapsing.
//! - Privacy: secrets, bearer/auth tokens, cookies, and OS home directory usernames are redacted.

mod crash;
mod layer;
mod redact;
mod report;
mod retention;
mod writer;

use audio_engine::sync::LockExt;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::fmt::Write as FmtWrite;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, mpsc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tracing::field::{Field, Visit};
use tracing::{Event, Level, Subscriber};
use tracing_subscriber::layer::{Context, SubscriberExt};
use tracing_subscriber::reload;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer, Registry};

use crash::install_panic_hook;
pub use crash::*;
use layer::FileLogLayer;
pub use redact::*;
pub use report::*;
use report::{floor_char_boundary, truncate_utf8};
pub use retention::*;
use retention::{
    is_crash_log_file, is_session_log_file, prune_crash_logs, prune_session_logs, rotated_log_path,
};
use writer::FLUSH_TIMEOUT;
pub use writer::*;

pub const MAX_LOG_FILE_BYTES: u64 = 2 * 1024 * 1024;

pub const MAX_LOG_FILES: usize = 3;

pub const MAX_CRASH_FILE_BYTES: usize = 256 * 1024;

pub const MAX_CRASH_FILES: usize = 5;

pub const MAX_TOTAL_LOG_BYTES: u64 =
    (MAX_LOG_FILE_BYTES * MAX_LOG_FILES as u64) + (MAX_CRASH_FILE_BYTES * MAX_CRASH_FILES) as u64;

pub const LOG_CHANNEL_CAPACITY: usize = 512;

pub const WRITE_BUFFER_BYTES: usize = 32 * 1024;

pub const CLIPBOARD_REPORT_MAX_BYTES: usize = 16 * 1024;

const ACTIVE_LOG_FILENAME: &str = "auralune.log";

const CRASH_LATEST_FILENAME: &str = "crash-latest.log";

const TRUNCATION_NOTICE: &str =
    "\n... [truncated for clipboard - use \"Export Log File\" for full logs]\n";

pub const DEFAULT_LOG_FILTER: &str = "auralune_desktop=info,audio_engine=info,storage=info,metadata=info,dsp_core=info,dsp_rubberband=info,dsp_soundtouch=info,dsp_stem=info,desktop_integration=info,domain=info,lofty=error,warn";

pub const VERBOSE_LOG_FILTER: &str = "auralune_desktop=debug,audio_engine=debug,storage=debug,metadata=debug,dsp_core=debug,dsp_rubberband=debug,dsp_soundtouch=debug,dsp_stem=debug,desktop_integration=debug,domain=debug,info";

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

fn flush_with_timeout(timeout: Duration) {
    if let Some(runtime) = RUNTIME.get()
        && let Some(writer) = runtime.writer.as_ref()
    {
        writer.flush(timeout);
    }
}

pub fn flush() {
    flush_with_timeout(FLUSH_TIMEOUT);
}

pub fn flush_and_shutdown() {
    if let Some(runtime) = RUNTIME.get()
        && let Some(writer) = runtime.writer.as_ref()
    {
        writer.shutdown(FLUSH_TIMEOUT);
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
            if let Ok(meta) = entry.metadata()
                && meta.is_file()
            {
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
