//! The diagnostic report that users can copy into a bug report.

use super::*;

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
        if let Some(prev) = read_file_tail(&rotated_log_path(dir, 1), prev_budget)
            && !prev.trim().is_empty()
        {
            session_log.push_str("--- Previous session log (tail) ---\n");
            session_log.push_str(&prev);
            if !prev.ends_with('\n') {
                session_log.push('\n');
            }
            session_log.push_str("--- Current session log ---\n");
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
    if len as usize > to_read
        && let Some(pos) = text.find('\n')
    {
        return Some(text[pos + 1..].to_string());
    }
    Some(text)
}

pub(super) fn floor_char_boundary(s: &str, mut index: usize) -> usize {
    if index >= s.len() {
        return s.len();
    }
    while index > 0 && !s.is_char_boundary(index) {
        index -= 1;
    }
    index
}

pub(super) fn truncate_utf8(s: &str, max_bytes: usize) -> &str {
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
    if let Some(nl) = tail.find('\n')
        && nl + 1 < tail.len()
    {
        return &tail[nl + 1..];
    }
    tail
}
