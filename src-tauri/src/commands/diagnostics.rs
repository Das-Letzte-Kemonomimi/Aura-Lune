//! Crash, diagnostic logging, and report export IPC commands.

use super::error::CommandError;
use crate::AppState;
use crate::logging::{self, DiagnosticHeader, LogStatusDto, RateLimiter};
use chrono::Utc;
use std::sync::LazyLock;
use std::time::Duration;
use tauri::State;

const FRONTEND_ERROR_RATE_LIMIT: u32 = 30;
const FRONTEND_ERROR_WINDOW: Duration = Duration::from_secs(60);
const MAX_FRONTEND_SOURCE_BYTES: usize = 128;
const MAX_FRONTEND_MESSAGE_BYTES: usize = 1024;
const MAX_FRONTEND_STACK_BYTES: usize = 3072;

static FRONTEND_ERRORS: LazyLock<RateLimiter> =
    LazyLock::new(|| RateLimiter::new(FRONTEND_ERROR_RATE_LIMIT, FRONTEND_ERROR_WINDOW));

fn truncate_str(s: &str, max_bytes: usize) -> &str {
    &s[..s.floor_char_boundary(max_bytes)]
}

fn collect_diagnostic_header(state: &AppState) -> DiagnosticHeader {
    let build = crate::updater::current_build_info();
    let status = logging::log_status();
    let (sample_rate, channels) = state.engine.stream_format().unwrap_or((0, 0));
    let buffer_ms = state.engine.audio_buffer_duration_ms();
    let dsp_block = state.engine.dsp_block_size();
    let engine_state = format!("{:?}", state.engine.state());
    let stream = if sample_rate > 0 {
        format!("{sample_rate}Hz/{channels}ch, ")
    } else {
        String::new()
    };
    let engine_summary =
        format!("state={engine_state}, {stream}buffer={buffer_ms}ms, block={dsp_block}");

    DiagnosticHeader {
        app_version: build.version,
        build_channel: build.channel,
        commit_short: build.commit_short,
        os_arch: format!("{}/{}", build.capabilities.platform, std::env::consts::ARCH),
        audio_backend: build.capabilities.audio_backend_label,
        gstreamer_version: super::health::gstreamer_version(),
        engine_summary,
        verbose_enabled: status.verbose_enabled,
        log_dir: status.log_dir,
        total_bytes: status.total_bytes,
        max_total_bytes: status.max_total_bytes,
        dropped_count: status.dropped_count,
    }
}

/// Returns current log directory path, disk usage, caps, and crash indicator.
#[tauri::command]
pub async fn get_log_status() -> Result<LogStatusDto, CommandError> {
    Ok(tokio::task::spawn_blocking(logging::log_status).await?)
}

/// Enables or disables session-only verbose (DEBUG) logging without changing disk caps.
#[tauri::command]
pub fn set_verbose_logging(enabled: bool) -> Result<bool, CommandError> {
    Ok(logging::set_verbose_logging(enabled)?)
}

/// Returns a sanitized diagnostic report (compact ~16 KiB by default for Discord/GitHub clipboard).
#[tauri::command]
pub async fn get_diagnostic_report(
    compact: Option<bool>,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    diagnostic_report(&state, compact.unwrap_or(true)).await
}

async fn diagnostic_report(state: &AppState, compact: bool) -> Result<String, CommandError> {
    state
        .run_blocking(move |state| {
            logging::build_diagnostic_report(&collect_diagnostic_header(state), compact)
        })
        .await
}

/// Exports the full sanitized diagnostic report to a `.txt` file.
/// Opens the native save dialog when `path` is omitted. Returns `None` if cancelled.
#[tauri::command]
pub async fn export_diagnostic_logs(
    path: Option<String>,
    state: State<'_, AppState>,
) -> Result<Option<String>, CommandError> {
    let target_path = match path {
        Some(p) if !p.trim().is_empty() => p,
        _ => {
            let date = Utc::now().format("%Y-%m-%d");
            let default_name = format!("auralune-diagnostics-{date}.txt");
            let picked = tokio::task::spawn_blocking(move || {
                crate::platform::dialogs::pick_save_destination(&default_name, "txt")
            })
            .await??;
            match picked {
                Some(p) => p,
                None => return Ok(None),
            }
        }
    };

    let safe_path = super::paths::ensure_writable_async(target_path).await?;
    let report = diagnostic_report(&state, false).await?;
    tokio::fs::write(&safe_path, report.as_bytes()).await?;
    Ok(Some(safe_path.to_string_lossy().into_owned()))
}

/// Opens the platform log directory in the system file manager.
#[tauri::command]
pub async fn open_logs_folder() -> Result<String, CommandError> {
    let log_dir = crate::platform::paths::log_dir()
        .ok_or_else(|| CommandError::not_found("Could not determine the logs folder location"))?;
    tokio::fs::create_dir_all(&log_dir).await?;
    let dir_str = log_dir.to_string_lossy().into_owned();
    tokio::task::spawn_blocking(move || crate::platform::dialogs::open_containing_folder(&dir_str))
        .await?
}

/// Clears rotated session logs and crash reports and truncates the active log file.
#[tauri::command]
pub async fn clear_diagnostic_logs() -> Result<LogStatusDto, CommandError> {
    tokio::task::spawn_blocking(|| {
        logging::clear_logs()?;
        Ok(logging::log_status())
    })
    .await?
}

/// Logs a rate-limited frontend error or warning into the shared rotating log file.
#[tauri::command]
pub fn log_frontend_error(
    level: String,
    source: String,
    message: String,
    stack: Option<String>,
) -> Result<(), CommandError> {
    if !FRONTEND_ERRORS.allow() {
        return Ok(());
    }
    let clean_source = truncate_str(source.trim(), MAX_FRONTEND_SOURCE_BYTES);
    let clean_message = truncate_str(message.trim(), MAX_FRONTEND_MESSAGE_BYTES);
    let clean_stack = stack
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| truncate_str(s, MAX_FRONTEND_STACK_BYTES));

    let body = match clean_stack {
        Some(st) => format!("[{clean_source}] {clean_message}\n{st}"),
        None => format!("[{clean_source}] {clean_message}"),
    };

    if level.eq_ignore_ascii_case("warn") {
        tracing::warn!(target: "auralune::frontend", "{body}");
    } else {
        tracing::error!(target: "auralune::frontend", "{body}");
    }
    Ok(())
}
