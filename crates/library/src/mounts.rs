//! Drives mounted inside a library folder. Once such a drive is gone its mount point is an
//! ordinary empty folder, and its files look deleted. So every scan remembers where drives were
//! mounted, and tracks below an absent one are kept.

use crate::folders::is_folder_available;
use crate::LibraryError;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use storage::Database;

/// App setting: JSON array of the mount points seen inside library folders.
pub const SETTING_LIBRARY_MOUNT_POINTS: &str = "library.mountPoints";

/// Known mount points with nothing there right now.
#[derive(Debug, Default)]
pub(crate) struct AbsentDrives(Vec<PathBuf>);

impl AbsentDrives {
    /// Remembers the drives mounted inside `roots`, and returns the known mount points
    /// (remembered, or listed in `/etc/fstab`) whose drive is not there.
    pub(crate) async fn find(db: &Database, roots: &[PathBuf]) -> Result<Self, LibraryError> {
        let stored: BTreeSet<PathBuf> = db
            .get_app_setting(SETTING_LIBRARY_MOUNT_POINTS)
            .await?
            .and_then(|json| serde_json::from_str(&json).ok())
            .unwrap_or_default();
        let roots = roots.to_vec();
        let (stored, survey) = tokio::task::spawn_blocking(move || {
            #[cfg(target_os = "linux")]
            let (mounted, listed) = {
                let read = |table: &str| std::fs::read_to_string(table).unwrap_or_default();
                (
                    mount_points(&read("/proc/self/mountinfo"), 4),
                    mount_points(&read("/etc/fstab"), 1),
                )
            };
            #[cfg(not(target_os = "linux"))]
            let (mounted, listed): (Vec<PathBuf>, Vec<PathBuf>) = (Vec::new(), Vec::new());
            let survey = survey(&stored, &mounted, &listed, &roots, is_folder_available);
            (stored, survey)
        })
        .await?;
        if survey.remember != stored {
            if let Ok(json) = serde_json::to_string(&survey.remember) {
                db.set_app_setting(SETTING_LIBRARY_MOUNT_POINTS, &json)
                    .await?;
            }
        }
        Ok(Self(survey.absent))
    }

    /// Whether `path` is on a drive that is not there.
    pub(crate) fn holds(&self, path: &Path) -> bool {
        self.0.iter().any(|mount| path.starts_with(mount))
    }
}

struct Survey {
    remember: BTreeSet<PathBuf>,
    absent: Vec<PathBuf>,
}

fn survey(
    remembered: &BTreeSet<PathBuf>,
    mounted: &[PathBuf],
    listed: &[PathBuf],
    roots: &[PathBuf],
    is_available: impl Fn(&Path) -> bool,
) -> Survey {
    let inside = |m: &&PathBuf| roots.iter().any(|r| *m != r && m.starts_with(r));
    let gone = |m: &&PathBuf| !mounted.contains(m) && !is_available(m);
    // A remembered folder that has files without a drive on it is an ordinary folder now.
    let mut remember: BTreeSet<PathBuf> = remembered
        .iter()
        .filter(|m| mounted.contains(m) || !is_available(m))
        .cloned()
        .collect();
    remember.extend(mounted.iter().filter(inside).cloned());
    let absent = remember
        .iter()
        .chain(listed.iter().filter(inside))
        .filter(gone)
        .cloned()
        .collect();
    Survey { remember, absent }
}

/// The mount points of a mount table: column `column` of `/proc/self/mountinfo` (4) or
/// `/etc/fstab` (1). Both write blanks and backslashes as octal escapes.
#[cfg(any(target_os = "linux", test))]
pub(crate) fn mount_points(table: &str, column: usize) -> Vec<PathBuf> {
    table
        .lines()
        .filter(|line| !line.trim_start().starts_with('#'))
        .filter_map(|line| line.split_ascii_whitespace().nth(column))
        .map(unescape_octal)
        .filter(|path| path.has_root())
        .collect()
}

#[cfg(any(target_os = "linux", test))]
fn unescape_octal(field: &str) -> PathBuf {
    let mut bytes = Vec::with_capacity(field.len());
    let mut rest = field.as_bytes();
    while let Some((&first, tail)) = rest.split_first() {
        let escaped = (first == b'\\')
            .then(|| tail.get(..3))
            .flatten()
            .and_then(|digits| std::str::from_utf8(digits).ok())
            .and_then(|digits| u8::from_str_radix(digits, 8).ok());
        match escaped {
            Some(byte) => {
                bytes.push(byte);
                rest = &tail[3..];
            }
            None => {
                bytes.push(first);
                rest = tail;
            }
        }
    }
    #[cfg(unix)]
    {
        use std::ffi::OsString;
        use std::os::unix::ffi::OsStringExt;
        PathBuf::from(OsString::from_vec(bytes))
    }
    #[cfg(not(unix))]
    {
        PathBuf::from(String::from_utf8_lossy(&bytes).into_owned())
    }
}

#[cfg(test)]
#[path = "mounts_test.rs"]
mod tests;
