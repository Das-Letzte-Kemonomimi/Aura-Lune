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
use serde::Serialize;
use std::fmt::Write as FmtWrite;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, mpsc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tracing::field::{Field, Visit};
use tracing::{Event, Subscriber};
use tracing_subscriber::layer::{Context, SubscriberExt};
use tracing_subscriber::reload;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::{EnvFilter, Layer, Registry};

use crash::install_panic_hook;
pub use crash::*;
use layer::FileLogLayer;
pub use redact::*;
use report::truncate_utf8;
pub use report::*;
use retention::{
    LogFile, log_files, prune_crash_logs, prune_session_logs, remove_log_files, session_log_path,
};
use writer::FLUSH_TIMEOUT;
pub use writer::*;

pub const CLIPBOARD_REPORT_MAX_BYTES: usize = 16 * 1024;

const ACTIVE_LOG_FILENAME: &str = "auralune.log";

const CRASH_LATEST_FILENAME: &str = "crash-latest.log";

const DEFAULT_LOG_FILTER: &str = "auralune_desktop=info,audio_engine=info,storage=info,metadata=info,dsp_core=info,dsp_rubberband=info,dsp_soundtouch=info,dsp_stem=info,desktop_integration=info,domain=info,lofty=error,warn";

const VERBOSE_LOG_FILTER: &str = "auralune_desktop=debug,audio_engine=debug,storage=debug,metadata=debug,dsp_core=debug,dsp_rubberband=debug,dsp_soundtouch=debug,dsp_stem=debug,desktop_integration=debug,domain=debug,info";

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
            max_file_bytes: 2 * 1024 * 1024,
            max_files: 3,
            max_crash_file_bytes: 256 * 1024,
            max_crash_files: 5,
            channel_capacity: 512,
            write_buffer_bytes: 32 * 1024,
        }
    }
}

impl LogConfig {
    pub fn max_total_bytes(&self) -> u64 {
        (self.max_file_bytes * self.max_files as u64)
            + (self.max_crash_file_bytes * self.max_crash_files) as u64
    }
}

#[derive(Debug, Clone, Default, Serialize)]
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
    #[error("Failed to update log filter: {0}")]
    Filter(#[from] reload::Error),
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
    filter: reload::Handle<EnvFilter, Registry>,
    verbose_enabled: AtomicBool,
}

static RUNTIME: OnceLock<LoggingRuntime> = OnceLock::new();

fn default_env_filter() -> EnvFilter {
    EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new(DEFAULT_LOG_FILTER))
}

fn writer() -> Option<&'static LogWriterHandle> {
    RUNTIME.get()?.writer.as_deref()
}

/// Initializes the global tracing subscriber, rotating file logger, and panic hook.
/// Falls back gracefully to stderr-only logging if the log directory cannot be created.
pub fn init_logging() {
    if RUNTIME.get().is_some() {
        return;
    }

    let (filter_layer, filter) = reload::Layer::new(default_env_filter());
    let log_dir = crate::platform::paths::log_dir();

    let writer = log_dir.clone().and_then(|dir| {
        LogWriterHandle::spawn(dir, LogConfig::default())
            .inspect_err(|err| eprintln!("Auralune: failed to initialize file logger: {err}"))
            .ok()
            .map(Arc::new)
    });

    let stderr_layer = tracing_subscriber::fmt::layer()
        .with_writer(io::stderr)
        .with_ansi(true);

    let file_layer = writer.clone().map(|writer| FileLogLayer { writer });

    let _ = tracing_subscriber::registry()
        .with(filter_layer)
        .with(stderr_layer)
        .with(file_layer)
        .try_init();

    let _ = RUNTIME.set(LoggingRuntime {
        log_dir: log_dir.clone(),
        writer,
        filter,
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

pub fn flush() {
    if let Some(writer) = writer() {
        writer.flush(FLUSH_TIMEOUT);
    }
}

pub fn flush_and_shutdown() {
    if let Some(writer) = writer() {
        writer.shutdown(FLUSH_TIMEOUT);
    }
}

pub fn set_verbose_logging(enabled: bool) -> Result<bool, LoggingError> {
    let runtime = RUNTIME.get().ok_or(LoggingError::NotInitialized)?;
    let (filter, state) = if enabled {
        (VERBOSE_LOG_FILTER, "enabled")
    } else {
        (DEFAULT_LOG_FILTER, "disabled")
    };
    runtime.filter.reload(EnvFilter::new(filter))?;
    runtime.verbose_enabled.store(enabled, Ordering::Relaxed);
    tracing::info!("Verbose session logging {state}");
    Ok(enabled)
}

pub fn log_status() -> LogStatusDto {
    flush();
    let config = LogConfig::default();
    let runtime = RUNTIME.get();
    let on_disk = match runtime.and_then(|runtime| runtime.log_dir.as_deref()) {
        Some(dir) => log_status_in_dir(dir, &config),
        None => LogStatusDto {
            max_total_bytes: config.max_total_bytes(),
            ..LogStatusDto::default()
        },
    };
    LogStatusDto {
        verbose_enabled: runtime.is_some_and(|r| r.verbose_enabled.load(Ordering::Relaxed)),
        dropped_count: writer().map_or(0, LogWriterHandle::dropped_count),
        ..on_disk
    }
}

/// What the log folder holds. The fields that describe the running app keep their defaults.
pub fn log_status_in_dir(dir: &Path, config: &LogConfig) -> LogStatusDto {
    let mut status = LogStatusDto {
        log_dir: dir.to_string_lossy().into_owned(),
        max_total_bytes: config.max_total_bytes(),
        ..LogStatusDto::default()
    };
    for (kind, entry) in log_files(dir).unwrap_or_default() {
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        status.total_bytes += meta.len();
        match kind {
            LogFile::Session(_) => status.session_file_count += 1,
            LogFile::LatestCrash => {
                status.crash_file_count += 1;
                status.has_recent_crash = meta.len() > 0;
            }
            LogFile::ArchivedCrash => status.crash_file_count += 1,
        }
    }
    status
}

pub fn clear_logs() -> Result<(), LoggingError> {
    let runtime = RUNTIME.get().ok_or(LoggingError::NotInitialized)?;
    match (&runtime.writer, &runtime.log_dir) {
        (Some(writer), _) => writer.clear(FLUSH_TIMEOUT),
        (None, Some(dir)) => remove_log_files(dir).map_err(LoggingError::io("read logs directory")),
        (None, None) => Ok(()),
    }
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
