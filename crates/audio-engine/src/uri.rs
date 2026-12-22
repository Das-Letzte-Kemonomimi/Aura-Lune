//! Converts file paths into correctly encoded URIs for GStreamer (`uridecodebin`).
//!
//! Paths with spaces, non-ASCII characters (e.g. Japanese titles) or `%` must be
//! percent-encoded. Ready `file://` URIs are decoded and re-encoded, which prevents
//! double encoding (`%20` → `%2520`).

use crate::AudioEngineError;
use std::path::{Path, PathBuf};

/// Whether the input is a network stream (passed through unchanged).
fn is_network_uri(s: &str) -> bool {
    s.starts_with("http://") || s.starts_with("https://")
}

/// Formats a `file://` URI fallback when `glib::filename_to_uri` fails, handling Windows drive
/// letters (`C:\...` → `file:///C:/...`), verbatim prefixes, and UNC shares (`\\server\share`).
pub fn format_fallback_file_uri(path_str: &str) -> String {
    let stripped = domain::paths::strip_verbatim_prefix_str(path_str);
    let normalized = stripped.replace('\\', "/");
    let bytes = normalized.as_bytes();
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'/' {
        return format!("file:///{normalized}");
    }
    if let Some(rest) = normalized.strip_prefix("//") {
        return format!("file://{rest}");
    }
    format!("file://{normalized}")
}

/// Encodes a path as a `file://` URI, canonicalising it when possible.
fn path_to_uri(path: &Path) -> String {
    let path: PathBuf = domain::paths::strip_verbatim_prefix(
        path.canonicalize().unwrap_or_else(|_| path.to_path_buf()),
    );
    glib::filename_to_uri(&path, None)
        .map(|u| u.to_string())
        .unwrap_or_else(|_| format_fallback_file_uri(&path.to_string_lossy()))
}

/// Turns a path or URI into a URI GStreamer can play. Does not check that the file exists.
pub fn media_uri(uri_or_path: &str) -> String {
    if is_network_uri(uri_or_path) {
        return uri_or_path.to_string();
    }
    if uri_or_path.starts_with("file://") {
        return match glib::filename_from_uri(uri_or_path) {
            Ok((path, _)) => path_to_uri(&path),
            Err(_) => uri_or_path.to_string(),
        };
    }
    path_to_uri(Path::new(uri_or_path))
}

/// Like [`media_uri`], but local paths and `file://` URIs must point to an existing file.
pub fn media_uri_checked(uri_or_path: &str) -> Result<String, AudioEngineError> {
    if !is_network_uri(uri_or_path) {
        let path = local_path(uri_or_path);
        if !path.exists() {
            return Err(AudioEngineError::FileNotFound(path.display().to_string()));
        }
    }
    Ok(media_uri(uri_or_path))
}

/// Turns a `file://` URI (decoding `%XX`) or a plain path into a local path.
/// For network streams the input is returned unchanged (such a path doesn't exist on disk).
pub fn local_path(uri_or_path: &str) -> PathBuf {
    if uri_or_path.starts_with("file://") {
        if let Ok((path, _)) = glib::filename_from_uri(uri_or_path) {
            return domain::paths::strip_verbatim_prefix(path);
        }
    }
    domain::paths::strip_verbatim_prefix(PathBuf::from(uri_or_path))
}
