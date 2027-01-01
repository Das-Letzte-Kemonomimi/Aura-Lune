//! Log file names, rotation order and the limits on how many are kept.

use super::*;

/// What a file in the log folder is, by its name.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum LogFile {
    /// Index 0 is the active file, the others are older ones in order of age.
    Session(usize),
    LatestCrash,
    ArchivedCrash,
}

impl LogFile {
    fn from_name(name: &str) -> Option<Self> {
        if name == ACTIVE_LOG_FILENAME {
            return Some(Self::Session(0));
        }
        if name == CRASH_LATEST_FILENAME {
            return Some(Self::LatestCrash);
        }
        let stem = name.strip_suffix(".log")?;
        if stem.starts_with("crash-") {
            return Some(Self::ArchivedCrash);
        }
        let index = stem.strip_prefix("auralune.")?.parse().ok()?;
        (index > 0).then_some(Self::Session(index))
    }
}

pub(super) fn session_log_path(dir: &Path, index: usize) -> PathBuf {
    match index {
        0 => dir.join(ACTIVE_LOG_FILENAME),
        _ => dir.join(format!("auralune.{index}.log")),
    }
}

/// The app's own files in the log folder. Anything else there is left alone.
pub(super) fn log_files(dir: &Path) -> io::Result<Vec<(LogFile, fs::DirEntry)>> {
    let files = fs::read_dir(dir)?
        .flatten()
        .filter_map(|entry| {
            Some((
                LogFile::from_name(&entry.file_name().to_string_lossy())?,
                entry,
            ))
        })
        .collect();
    Ok(files)
}

pub(super) fn remove_log_files(dir: &Path) -> io::Result<()> {
    if dir.exists() {
        for (_, entry) in log_files(dir)? {
            let _ = fs::remove_file(entry.path());
        }
    }
    Ok(())
}

pub(super) fn prune_session_logs(dir: &Path, max_files: usize) {
    for (kind, entry) in log_files(dir).unwrap_or_default() {
        if matches!(kind, LogFile::Session(index) if index >= max_files) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

pub(super) fn prune_crash_logs(dir: &Path, max_crash_files: usize) {
    let files = log_files(dir).unwrap_or_default();
    let has_latest = files.iter().any(|(kind, _)| *kind == LogFile::LatestCrash);
    let mut archives: Vec<_> = files
        .into_iter()
        .filter(|(kind, _)| *kind == LogFile::ArchivedCrash)
        .map(|(_, entry)| {
            let modified = entry.metadata().and_then(|m| m.modified()).ok();
            // The name holds the time, which decides between two files of the same moment.
            (modified, entry.file_name(), entry.path())
        })
        .collect();

    archives.sort_unstable_by(|a, b| b.cmp(a));
    let max_archives = max_crash_files.saturating_sub(usize::from(has_latest));
    for (_, _, path) in archives.into_iter().skip(max_archives) {
        let _ = fs::remove_file(path);
    }
}
