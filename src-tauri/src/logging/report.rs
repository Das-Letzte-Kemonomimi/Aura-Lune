//! The diagnostic report that users can copy into a bug report.

use super::*;

const TRUNCATION_NOTICE: &str =
    "\n... [truncated for clipboard - use \"Export Log File\" for full logs]\n";

const CRASH_TITLE: &str = "\n## Recent Crash Report\n";

const LOG_TITLE: &str = "\n## Recent Session Logs\n";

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

pub fn build_diagnostic_report(header: &DiagnosticHeader, compact_for_clipboard: bool) -> String {
    flush();
    match RUNTIME.get().and_then(|runtime| runtime.log_dir.as_deref()) {
        Some(dir) => build_diagnostic_report_in_dir(
            dir,
            &LogConfig::default(),
            header,
            compact_for_clipboard,
        ),
        None => format_header_section(header),
    }
}

/// The header, the last crash and the session log. For the clipboard (Discord, GitHub issues)
/// each part is cut so that the report stays within `CLIPBOARD_REPORT_MAX_BYTES`.
pub fn build_diagnostic_report_in_dir(
    dir: &Path,
    config: &LogConfig,
    header: &DiagnosticHeader,
    compact_for_clipboard: bool,
) -> String {
    let header = format_header_section(header);
    let crash = read_file_tail(
        &dir.join(CRASH_LATEST_FILENAME),
        config.max_crash_file_bytes,
    )
    .map_or_default(|text| sanitize_log_text(&text));
    let log = sanitize_log_text(&if compact_for_clipboard {
        read_file_tail(&session_log_path(dir, 0), CLIPBOARD_REPORT_MAX_BYTES * 2)
            .unwrap_or_default()
    } else {
        read_session_logs(dir, config.max_file_bytes as usize)
    });

    let (header_limit, crash_limit) = if compact_for_clipboard {
        (
            CLIPBOARD_REPORT_MAX_BYTES / 2,
            CLIPBOARD_REPORT_MAX_BYTES / 3,
        )
    } else {
        (usize::MAX, usize::MAX)
    };
    let mut report = truncate_utf8(&header, header_limit).to_string();
    let mut truncated = report.len() < header.len();

    if !crash.trim().is_empty() {
        let shown = truncate_utf8(&crash, crash_limit);
        truncated |= shown.len() < crash.len();
        push_section(&mut report, CRASH_TITLE, shown);
    }

    let log_limit = if compact_for_clipboard {
        // One byte for the line break that a section may need at its end.
        CLIPBOARD_REPORT_MAX_BYTES - (report.len() + LOG_TITLE.len() + TRUNCATION_NOTICE.len() + 1)
    } else {
        usize::MAX
    };
    let shown = tail_utf8_lines(&log, log_limit);
    truncated |= shown.len() < log.len();
    if log.trim().is_empty() {
        push_section(&mut report, LOG_TITLE, "(no session log entries yet)\n");
    } else {
        push_section(&mut report, LOG_TITLE, shown);
    }

    if truncated {
        report.push_str(TRUNCATION_NOTICE);
    }
    report
}

/// The active session log, after the end of the previous one when it is still short.
fn read_session_logs(dir: &Path, max_bytes: usize) -> String {
    let active = read_file_tail(&session_log_path(dir, 0), max_bytes).unwrap_or_default();
    if active.len() >= max_bytes / 2 {
        return active;
    }
    let previous =
        read_file_tail(&session_log_path(dir, 1), max_bytes - active.len()).unwrap_or_default();
    if previous.trim().is_empty() {
        return active;
    }
    let mut logs = String::new();
    push_section(
        &mut logs,
        "--- Previous session log (tail) ---\n",
        &previous,
    );
    push_section(&mut logs, "--- Current session log ---\n", &active);
    logs
}

fn push_section(report: &mut String, title: &str, text: &str) {
    report.push_str(title);
    report.push_str(text);
    if !report.ends_with('\n') {
        report.push('\n');
    }
}

fn format_header_section(header: &DiagnosticHeader) -> String {
    let timestamp = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let log_dir = sanitize_log_text(&header.log_dir);
    format!(
        "=== Aura-Lune Diagnostic Report ===\n\
         Generated:   {timestamp}\n\
         Version:     {} ({} / {})\n\
         OS/Arch:     {}\n\
         Audio:       {}\n\
         GStreamer:   {}\n\
         Engine:      {}\n\
         Verbose:     {}\n\
         Log Dir:     {log_dir}\n\
         Log Usage:   {} / {} bytes (dropped: {})\n",
        header.app_version,
        header.build_channel,
        header.commit_short,
        header.os_arch,
        header.audio_backend,
        header.gstreamer_version,
        header.engine_summary,
        header.verbose_enabled,
        header.total_bytes,
        header.max_total_bytes,
        header.dropped_count,
    )
}

fn read_file_tail(path: &Path, max_bytes: usize) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let skipped = file.metadata().ok()?.len().saturating_sub(max_bytes as u64);
    file.seek(SeekFrom::Start(skipped)).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    match text.split_once('\n') {
        // The first line is probably cut.
        Some((_, whole_lines)) if skipped > 0 => Some(whole_lines.to_string()),
        _ => Some(text.into_owned()),
    }
}

pub(super) fn truncate_utf8(s: &str, max_bytes: usize) -> &str {
    &s[..s.floor_char_boundary(max_bytes)]
}

fn tail_utf8_lines(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let tail = &s[s.ceil_char_boundary(s.len() - max_bytes)..];
    match tail.split_once('\n') {
        Some((_, whole_lines)) if !whole_lines.is_empty() => whole_lines,
        _ => tail,
    }
}
