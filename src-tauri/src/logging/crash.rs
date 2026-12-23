//! Panic hook and crash report files.

use super::*;

const PANIC_FLUSH_TIMEOUT: Duration = Duration::from_millis(500);

pub(super) fn install_panic_hook(log_dir: PathBuf, config: LogConfig) {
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
