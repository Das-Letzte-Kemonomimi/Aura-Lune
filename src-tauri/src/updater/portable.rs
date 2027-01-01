//! Safe extraction, validation, and staging for Windows portable `.zip` updates.
//!
//! Pure cross-platform logic (no `#[cfg(target_os)]`) so archive traversal, Windows reserved
//! names, symlink rejection, size caps, layout detection, and manifest generation are all tested
//! on both Linux CI and Windows.

use super::{
    PORTABLE_EXE_NAME, PORTABLE_MANIFEST_NAME, PORTABLE_MARKER_NAME, PORTABLE_STAGE_DIR_NAME,
    PORTABLE_STAGE_TMP_NAME, file_starts_with,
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

const COMMIT_ATTEMPTS: u64 = 6;
const COMMIT_BACKOFF_MS: u64 = 100;
const SYMLINK_FILE_TYPE: u32 = 0o120000;
const FILE_TYPE_MASK: u32 = 0o170000;

type Archive = zip::ZipArchive<std::fs::File>;

/// Manifest recording the top-level entries installed from a portable update archive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PortableManifest {
    pub version: u32,
    pub entries: Vec<String>,
}

/// Whether `path` starts with the Windows PE `MZ` signature.
pub fn validate_pe_header(path: &Path) -> bool {
    file_starts_with(path, b"MZ")
}

/// Removes the temporary folder of a staging that failed. Once it was renamed there is nothing left.
struct RemoveOnDrop(PathBuf);

impl Drop for RemoveOnDrop {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct ParsedEntry {
    index: usize,
    /// Path below the app folder.
    segments: Vec<String>,
    is_dir: bool,
}

fn invalid(message: impl Into<String>) -> CommandError {
    CommandError::validation(message)
}

fn failed_to(action: &'static str) -> impl FnOnce(std::io::Error) -> CommandError {
    move |e| CommandError::from(e).context(format!("Failed to {action}"))
}

/// The parts of the path of an entry, and whether it is a folder.
fn validate_entry_path(raw: &str) -> Result<(Vec<String>, bool), CommandError> {
    if raw.contains('\0') {
        return Err(invalid(
            "Portable archive contains an entry with a NUL byte",
        ));
    }
    let normalized = raw.replace('\\', "/");
    if normalized.starts_with('/') {
        return Err(invalid(format!(
            "Portable archive contains an absolute path: {raw}"
        )));
    }
    let mut segments = Vec::new();
    for segment in normalized.split('/').filter(|segment| !segment.is_empty()) {
        let problem = if segment == "." || segment == ".." {
            "an unsafe path segment"
        } else if segment.contains(':') {
            // Anywhere, not only first: Windows' `PathBuf::push("C:")` replaces the whole path.
            "a ':'"
        } else if segment.ends_with(['.', ' ']) {
            "an invalid trailing dot/space segment"
        } else if domain::paths::is_windows_reserved_name(segment) {
            "a reserved Windows device name"
        } else {
            segments.push(segment.to_string());
            continue;
        };
        return Err(invalid(format!(
            "Portable archive contains {problem} in '{raw}'"
        )));
    }
    Ok((segments, normalized.ends_with('/')))
}

/// Takes away the folder that some archives wrap around everything.
fn strip_wrapper(entries: &mut Vec<ParsedEntry>) -> Result<(), CommandError> {
    let has_exe = |entries: &[ParsedEntry]| {
        entries.iter().any(|entry| {
            !entry.is_dir
                && matches!(&entry.segments[..], [name] if name.eq_ignore_ascii_case(PORTABLE_EXE_NAME))
        })
    };
    if has_exe(entries) {
        return Ok(());
    }
    let Some(root) = entries.first().map(|entry| entry.segments[0].clone()) else {
        return Err(invalid("Portable archive is empty"));
    };
    let is_wrapped = entries
        .iter()
        .all(|entry| entry.segments[0].eq_ignore_ascii_case(&root));
    for entry in entries.iter_mut() {
        entry.segments.remove(0);
    }
    entries.retain(|entry| !entry.segments.is_empty());
    if is_wrapped && has_exe(entries) {
        return Ok(());
    }
    Err(invalid(format!(
        "Portable archive does not contain {PORTABLE_EXE_NAME}"
    )))
}

fn is_internal_updater_entry(name: &str) -> bool {
    name.to_ascii_lowercase().starts_with(".auralune-update-")
}

fn has_gstreamer_plugins(stage_root: &Path) -> bool {
    let plugin_dir = stage_root
        .join("gstreamer")
        .join("lib")
        .join("gstreamer-1.0");
    std::fs::read_dir(plugin_dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .any(|path| {
            path.is_file()
                && path
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("dll"))
        })
}

/// Windows refuses while a virus scanner still reads the files.
fn with_retry(mut action: impl FnMut() -> std::io::Result<()>) -> std::io::Result<()> {
    for attempt in 1..COMMIT_ATTEMPTS {
        if action().is_ok() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(COMMIT_BACKOFF_MS * attempt));
    }
    action()
}

fn remove_dir_with_retry(path: &Path) -> std::io::Result<()> {
    with_retry(|| match std::fs::remove_dir_all(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        result => result,
    })
}

/// Validates every entry name before anything is written.
fn parse_entries(archive: &mut Archive) -> Result<Vec<ParsedEntry>, CommandError> {
    if archive.is_empty() {
        return Err(invalid("Portable archive is empty"));
    }
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(invalid(format!(
            "Portable archive exceeds the maximum entry count ({MAX_ARCHIVE_ENTRIES})"
        )));
    }
    let mut entries = Vec::with_capacity(archive.len());
    for index in 0..archive.len() {
        let entry = archive
            .by_index(index)
            .map_err(|e| invalid(format!("Invalid zip entry #{index}: {e}")))?;
        let name = entry
            .name()
            .map_err(|e| invalid(format!("Invalid zip entry #{index} name: {e}")))?;
        if entry
            .unix_mode()
            .is_some_and(|mode| (mode & FILE_TYPE_MASK) == SYMLINK_FILE_TYPE)
        {
            return Err(invalid(format!(
                "Portable archive contains a forbidden symlink entry: {name}"
            )));
        }
        let (segments, is_dir) = validate_entry_path(&name)?;
        if !segments.is_empty() {
            entries.push(ParsedEntry {
                index,
                segments,
                is_dir,
            });
        }
    }
    strip_wrapper(&mut entries)?;
    let mut top_level = entries.iter().map(|entry| &entry.segments[0]);
    if let Some(name) = top_level.find(|name| is_internal_updater_entry(name)) {
        return Err(invalid(format!(
            "Portable archive contains a reserved updater entry: {name}"
        )));
    }
    Ok(entries)
}

/// Extracts one entry, with byte caps on the actual decompressed output. Returns its size.
fn extract_entry(
    archive: &mut Archive,
    parsed: &ParsedEntry,
    dest: &Path,
    written_before: u64,
) -> Result<u64, CommandError> {
    if parsed.is_dir {
        std::fs::create_dir_all(dest)
            .map_err(failed_to("create directory while staging update"))?;
        return Ok(0);
    }
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)
            .map_err(failed_to("create parent directory for update file"))?;
    }
    let mut entry = archive
        .by_index(parsed.index)
        .map_err(|e| invalid(format!("Failed to read zip entry #{}: {e}", parsed.index)))?;
    let too_large = || {
        invalid(format!(
            "Update archive entry '{}' exceeds the single-file size limit",
            parsed.segments.join("/")
        ))
    };
    if entry.size() > MAX_SINGLE_FILE_BYTES {
        return Err(too_large());
    }
    let remaining = MAX_ARCHIVE_TOTAL_BYTES.saturating_sub(written_before);
    let limit = MAX_SINGLE_FILE_BYTES.min(remaining);
    let mut out =
        std::fs::File::create(dest).map_err(failed_to("create extracted portable update file"))?;
    let copied = std::io::copy(&mut (&mut entry).take(limit + 1), &mut out)
        .map_err(failed_to("extract portable update file"))?;
    if copied > MAX_SINGLE_FILE_BYTES {
        return Err(too_large());
    }
    if copied > remaining {
        return Err(invalid(
            "Portable archive exceeds the maximum total extracted size",
        ));
    }
    out.sync_all()
        .map_err(failed_to("flush extracted portable update file"))?;
    Ok(copied)
}

/// Validates and extracts a downloaded portable `.zip` archive into
/// `<exe_dir>/.auralune-update-stage`, returning the committed staging directory.
pub fn stage_portable_archive(zip_path: &Path, exe_dir: &Path) -> Result<PathBuf, CommandError> {
    if !file_starts_with(zip_path, b"PK\x03\x04") {
        return Err(invalid(
            "The downloaded file is not a valid portable zip archive",
        ));
    }
    let file = std::fs::File::open(zip_path).map_err(failed_to("open the downloaded archive"))?;
    let mut archive =
        Archive::new(file).map_err(|e| invalid(format!("Invalid portable zip archive: {e}")))?;
    let entries = parse_entries(&mut archive)?;

    let stage_tmp = exe_dir.join(PORTABLE_STAGE_TMP_NAME);
    remove_dir_with_retry(&stage_tmp)
        .map_err(failed_to("clear previous temporary update directory"))?;
    std::fs::create_dir_all(&stage_tmp)
        .map_err(failed_to("create temporary update staging directory"))?;
    let _cleanup = RemoveOnDrop(stage_tmp.clone());

    let mut total_written = 0;
    for entry in &entries {
        let dest = entry
            .segments
            .iter()
            .fold(stage_tmp.clone(), |path, segment| path.join(segment));
        total_written += extract_entry(&mut archive, entry, &dest, total_written)?;
    }
    if !validate_pe_header(&stage_tmp.join(PORTABLE_EXE_NAME)) {
        return Err(invalid(format!(
            "Portable archive does not contain a valid {PORTABLE_EXE_NAME}"
        )));
    }
    if !has_gstreamer_plugins(&stage_tmp) {
        return Err(invalid(
            "Portable archive is missing bundled GStreamer plugins (gstreamer/lib/gstreamer-1.0/*.dll)",
        ));
    }

    let marker_path = stage_tmp.join(PORTABLE_MARKER_NAME);
    if !marker_path.is_file() {
        std::fs::write(&marker_path, b"portable\n")
            .map_err(failed_to("write portable marker into staged update"))?;
    }
    let installed: BTreeSet<String> = entries
        .into_iter()
        .map(|mut entry| entry.segments.swap_remove(0))
        .chain([PORTABLE_MARKER_NAME, PORTABLE_MANIFEST_NAME].map(String::from))
        .collect();
    let manifest = PortableManifest {
        version: 1,
        entries: installed.into_iter().collect(),
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest)
        .map_err(|e| CommandError::internal(format!("Failed to encode portable manifest: {e}")))?;
    std::fs::write(stage_tmp.join(PORTABLE_MANIFEST_NAME), manifest_bytes)
        .map_err(failed_to("write portable manifest into staged update"))?;

    let stage_dir = exe_dir.join(PORTABLE_STAGE_DIR_NAME);
    remove_dir_with_retry(&stage_dir)
        .map_err(failed_to("replace previous staged portable update"))?;
    with_retry(|| std::fs::rename(&stage_tmp, &stage_dir))
        .map_err(failed_to("commit staged portable update"))?;
    Ok(stage_dir)
}
