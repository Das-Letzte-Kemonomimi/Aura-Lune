//! Log file names, rotation order and the limits on how many are kept.

use super::*;

pub(super) fn rotated_log_path(dir: &Path, index: usize) -> PathBuf {
    dir.join(format!("auralune.{index}.log"))
}

pub(super) fn is_session_log_file(name: &str) -> bool {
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

pub(super) fn is_crash_log_file(name: &str) -> bool {
    name.starts_with("crash-") && name.ends_with(".log")
}

pub(super) fn prune_session_logs(dir: &Path, max_files: usize) {
    let max_files = max_files.max(1);
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if let Some(idx) = session_log_index(&name_str)
            && (idx == 0 || idx >= max_files)
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}

pub(super) fn prune_crash_logs(dir: &Path, max_crash_files: usize) {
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
