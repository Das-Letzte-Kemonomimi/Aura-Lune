//! Safe extraction, validation, and staging for Windows portable `.zip` updates.
//!
//! Pure cross-platform logic (no `#[cfg(target_os)]`) so archive traversal, Windows reserved
//! names, symlink rejection, size caps, layout detection, and manifest generation are all tested
//! on both Linux CI and Windows.

use super::{
    PORTABLE_EXE_NAME, PORTABLE_MANIFEST_NAME, PORTABLE_MARKER_NAME, PORTABLE_STAGE_DIR_NAME,
    PORTABLE_STAGE_TMP_NAME,
};
use crate::commands::error::CommandError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Maximum number of entries allowed in a portable update archive.
pub const MAX_ARCHIVE_ENTRIES: usize = 2048;
/// Maximum total decompressed bytes allowed across the entire portable archive (1 GiB).
pub const MAX_ARCHIVE_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;
/// Maximum decompressed bytes allowed for a single file inside the portable archive (512 MiB).
pub const MAX_SINGLE_FILE_BYTES: u64 = 512 * 1024 * 1024;

const COMMIT_ATTEMPTS: usize = 6;
const COMMIT_BACKOFF_MS: u64 = 100;
const SYMLINK_FILE_TYPE: u32 = 0o120000;
const FILE_TYPE_MASK: u32 = 0o170000;

/// Manifest recording the top-level entries installed from a portable update archive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PortableManifest {
    pub version: u32,
    pub entries: Vec<String>,
}

/// Whether `path` starts with the Windows PE `MZ` signature.
pub fn validate_pe_header(path: &Path) -> bool {
    let mut magic = [0u8; 2];
    std::fs::File::open(path)
        .and_then(|mut f| f.read_exact(&mut magic))
        .is_ok()
        && magic == *b"MZ"
}

/// Whether `path` starts with the ZIP local file header signature (`PK\x03\x04`).
pub fn validate_zip_header(path: &Path) -> bool {
    let mut magic = [0u8; 4];
    std::fs::File::open(path)
        .and_then(|mut f| f.read_exact(&mut magic))
        .is_ok()
        && magic == *b"PK\x03\x04"
}

/// Removes a staging directory on drop unless [`DirGuard::disarm`] was called.
struct DirGuard {
    path: PathBuf,
    armed: bool,
}

impl DirGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for DirGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }
}

struct ParsedEntry {
    index: usize,
    segments: Vec<String>,
    is_dir: bool,
}

fn validate_entry_path(raw: &str) -> Result<(Vec<String>, bool), CommandError> {
    if raw.contains('\0') {
        return Err(CommandError::validation(
            "Portable archive contains an entry with a NUL byte",
        ));
    }
    let normalized = raw.replace('\\', "/");
    if normalized.starts_with('/') {
        return Err(CommandError::validation(format!(
            "Portable archive contains an absolute path: {raw}"
        )));
    }
    let is_dir = normalized.ends_with('/');
    let trimmed = normalized.trim_end_matches('/');
    if trimmed.is_empty() {
        return Ok((Vec::new(), true));
    }

    let mut segments = Vec::new();
    for seg in trimmed.split('/') {
        if seg.is_empty() {
            continue;
        }
        if seg == "." || seg == ".." {
            return Err(CommandError::validation(format!(
                "Portable archive contains an unsafe path segment in '{raw}'"
            )));
        }
        // Anywhere, not only first: Windows' `PathBuf::push("C:")` replaces the whole path.
        if seg.contains(':') {
            return Err(CommandError::validation(format!(
                "Portable archive contains a ':' in a path: {raw}"
            )));
        }
        if seg.ends_with('.') || seg.ends_with(' ') {
            return Err(CommandError::validation(format!(
                "Portable archive contains an invalid trailing dot/space segment in '{raw}'"
            )));
        }
        if domain::paths::is_windows_reserved_name(seg) {
            return Err(CommandError::validation(format!(
                "Portable archive contains a reserved Windows device name in '{raw}'"
            )));
        }
        segments.push(seg.to_string());
    }
    Ok((segments, is_dir))
}

fn detect_strip_prefix(entries: &[ParsedEntry]) -> Result<Option<String>, CommandError> {
    let has_root_exe = entries.iter().any(|e| {
        !e.is_dir && e.segments.len() == 1 && e.segments[0].eq_ignore_ascii_case(PORTABLE_EXE_NAME)
    });
    if has_root_exe {
        return Ok(None);
    }

    let mut common_root: Option<&str> = None;
    for entry in entries {
        let Some(first) = entry.segments.first() else {
            continue;
        };
        match common_root {
            None => common_root = Some(first.as_str()),
            Some(existing) if existing.eq_ignore_ascii_case(first) => {}
            Some(_) => {
                return Err(CommandError::validation(format!(
                    "Portable archive does not contain {PORTABLE_EXE_NAME}"
                )));
            }
        }
    }

    let Some(root) = common_root else {
        return Err(CommandError::validation("Portable archive is empty"));
    };
    let has_wrapped_exe = entries.iter().any(|e| {
        !e.is_dir
            && e.segments.len() == 2
            && e.segments[0].eq_ignore_ascii_case(root)
            && e.segments[1].eq_ignore_ascii_case(PORTABLE_EXE_NAME)
    });
    if !has_wrapped_exe {
        return Err(CommandError::validation(format!(
            "Portable archive does not contain {PORTABLE_EXE_NAME}"
        )));
    }
    Ok(Some(root.to_string()))
}

fn is_internal_updater_entry(name: &str) -> bool {
    name.to_ascii_lowercase().starts_with(".auralune-update-")
}

fn has_gstreamer_plugins(stage_root: &Path) -> bool {
    let plugin_dir = stage_root
        .join("gstreamer")
        .join("lib")
        .join("gstreamer-1.0");
    let Ok(read_dir) = std::fs::read_dir(plugin_dir) else {
        return false;
    };
    read_dir.flatten().any(|entry| {
        let path = entry.path();
        path.is_file()
            && path
                .extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("dll"))
    })
}

fn remove_dir_with_retry(path: &Path) -> Result<(), std::io::Error> {
    let mut last_err = None;
    for attempt in 0..COMMIT_ATTEMPTS {
        if !path.exists() {
            return Ok(());
        }
        match std::fs::remove_dir_all(path) {
            Ok(()) => return Ok(()),
            Err(e) => last_err = Some(e),
        }
        if attempt + 1 < COMMIT_ATTEMPTS {
            std::thread::sleep(Duration::from_millis(
                COMMIT_BACKOFF_MS * (attempt as u64 + 1),
            ));
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::other("Failed to remove existing staging dir")))
}

fn rename_with_retry(from: &Path, to: &Path) -> Result<(), std::io::Error> {
    let mut last_err = None;
    for attempt in 0..COMMIT_ATTEMPTS {
        match std::fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) => last_err = Some(e),
        }
        if attempt + 1 < COMMIT_ATTEMPTS {
            std::thread::sleep(Duration::from_millis(
                COMMIT_BACKOFF_MS * (attempt as u64 + 1),
            ));
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::other("Failed to commit staging dir")))
}

/// Validates and extracts a downloaded portable `.zip` archive into
/// `<exe_dir>/.auralune-update-stage`, returning the committed staging directory.
pub fn stage_portable_archive(zip_path: &Path, exe_dir: &Path) -> Result<PathBuf, CommandError> {
    if !validate_zip_header(zip_path) {
        return Err(CommandError::validation(
            "The downloaded file is not a valid portable zip archive",
        ));
    }

    let file = std::fs::File::open(zip_path)
        .map_err(|e| CommandError::from(e).context("Failed to open the downloaded archive"))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| CommandError::validation(format!("Invalid portable zip archive: {e}")))?;

    if archive.is_empty() {
        return Err(CommandError::validation("Portable archive is empty"));
    }
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(CommandError::validation(format!(
            "Portable archive exceeds the maximum entry count ({MAX_ARCHIVE_ENTRIES})"
        )));
    }

    // First pass: validate every entry name and detect flat vs single-wrapper-dir layout.
    let mut parsed_entries = Vec::with_capacity(archive.len());
    for index in 0..archive.len() {
        let entry = archive
            .by_index(index)
            .map_err(|e| CommandError::validation(format!("Invalid zip entry #{index}: {e}")))?;
        let entry_name = entry
            .name()
            .map_err(|e| CommandError::validation(format!("Invalid zip entry #{index} name: {e}")))?
            .into_owned();
        if entry
            .unix_mode()
            .is_some_and(|mode| (mode & FILE_TYPE_MASK) == SYMLINK_FILE_TYPE)
        {
            return Err(CommandError::validation(format!(
                "Portable archive contains a forbidden symlink entry: {entry_name}"
            )));
        }
        let (segments, is_dir) = validate_entry_path(&entry_name)?;
        if !segments.is_empty() {
            parsed_entries.push(ParsedEntry {
                index,
                segments,
                is_dir,
            });
        }
    }

    let strip_prefix = detect_strip_prefix(&parsed_entries)?;
    for entry in &parsed_entries {
        let rel_first = if strip_prefix.is_some() {
            entry.segments.get(1)
        } else {
            entry.segments.first()
        };
        if let Some(first) = rel_first
            && is_internal_updater_entry(first)
        {
            return Err(CommandError::validation(format!(
                "Portable archive contains a reserved updater entry: {first}"
            )));
        }
    }

    let stage_tmp = exe_dir.join(PORTABLE_STAGE_TMP_NAME);
    if stage_tmp.exists() {
        remove_dir_with_retry(&stage_tmp).map_err(|e| {
            CommandError::from(e).context("Failed to clear previous temporary update directory")
        })?;
    }
    std::fs::create_dir_all(&stage_tmp).map_err(|e| {
        CommandError::from(e).context("Failed to create temporary update staging directory")
    })?;
    let mut guard = DirGuard::new(stage_tmp.clone());

    // Second pass: extract entries with strict byte caps on actual decompressed output.
    let mut total_written: u64 = 0;
    let mut top_level_entries = BTreeSet::new();
    for parsed in &parsed_entries {
        let rel_segments = if strip_prefix.is_some() {
            &parsed.segments[1..]
        } else {
            &parsed.segments[..]
        };
        if rel_segments.is_empty() {
            continue;
        }
        top_level_entries.insert(rel_segments[0].clone());

        let mut dest = stage_tmp.clone();
        for seg in rel_segments {
            dest.push(seg);
        }

        if parsed.is_dir {
            std::fs::create_dir_all(&dest).map_err(|e| {
                CommandError::from(e).context("Failed to create directory while staging update")
            })?;
            continue;
        }

        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                CommandError::from(e).context("Failed to create parent directory for update file")
            })?;
        }

        let mut entry = archive.by_index(parsed.index).map_err(|e| {
            CommandError::validation(format!("Failed to read zip entry #{}: {e}", parsed.index))
        })?;
        let entry_name = entry
            .name()
            .map_err(|e| {
                CommandError::validation(format!("Invalid zip entry #{} name: {e}", parsed.index))
            })?
            .into_owned();
        if entry.size() > MAX_SINGLE_FILE_BYTES {
            return Err(CommandError::validation(format!(
                "Update archive entry '{entry_name}' exceeds the single-file size limit"
            )));
        }
        let remaining_total = MAX_ARCHIVE_TOTAL_BYTES.saturating_sub(total_written);
        let limit = MAX_SINGLE_FILE_BYTES.min(remaining_total);

        let mut out = std::fs::File::create(&dest).map_err(|e| {
            CommandError::from(e).context("Failed to create extracted portable update file")
        })?;
        let mut limited = (&mut entry).take(limit.saturating_add(1));
        let copied = std::io::copy(&mut limited, &mut out)
            .map_err(|e| CommandError::from(e).context("Failed to extract portable update file"))?;
        if copied > MAX_SINGLE_FILE_BYTES {
            return Err(CommandError::validation(format!(
                "Update archive entry '{entry_name}' exceeds the single-file size limit"
            )));
        }
        total_written = total_written
            .checked_add(copied)
            .filter(|&sum| sum <= MAX_ARCHIVE_TOTAL_BYTES)
            .ok_or_else(|| {
                CommandError::validation(
                    "Portable archive exceeds the maximum total extracted size",
                )
            })?;
        out.sync_all().map_err(|e| {
            CommandError::from(e).context("Failed to flush extracted portable update file")
        })?;
    }

    // Validate payload integrity.
    let staged_exe = stage_tmp.join(PORTABLE_EXE_NAME);
    if !staged_exe.is_file() || !validate_pe_header(&staged_exe) {
        return Err(CommandError::validation(format!(
            "Portable archive does not contain a valid {PORTABLE_EXE_NAME}"
        )));
    }
    if !has_gstreamer_plugins(&stage_tmp) {
        return Err(CommandError::validation(
            "Portable archive is missing bundled GStreamer plugins (gstreamer/lib/gstreamer-1.0/*.dll)",
        ));
    }

    let marker_path = stage_tmp.join(PORTABLE_MARKER_NAME);
    if !marker_path.is_file() {
        std::fs::write(&marker_path, b"portable\n").map_err(|e| {
            CommandError::from(e).context("Failed to write portable marker into staged update")
        })?;
    }
    top_level_entries.insert(PORTABLE_MARKER_NAME.to_string());
    top_level_entries.insert(PORTABLE_MANIFEST_NAME.to_string());

    let manifest = PortableManifest {
        version: 1,
        entries: top_level_entries.into_iter().collect(),
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest)
        .map_err(|e| CommandError::internal(format!("Failed to encode portable manifest: {e}")))?;
    std::fs::write(stage_tmp.join(PORTABLE_MANIFEST_NAME), manifest_bytes).map_err(|e| {
        CommandError::from(e).context("Failed to write portable manifest into staged update")
    })?;

    let stage_dir = exe_dir.join(PORTABLE_STAGE_DIR_NAME);
    if stage_dir.exists() {
        remove_dir_with_retry(&stage_dir).map_err(|e| {
            CommandError::from(e).context("Failed to replace previous staged portable update")
        })?;
    }
    rename_with_retry(&stage_tmp, &stage_dir)
        .map_err(|e| CommandError::from(e).context("Failed to commit staged portable update"))?;
    guard.disarm();
    Ok(stage_dir)
}
