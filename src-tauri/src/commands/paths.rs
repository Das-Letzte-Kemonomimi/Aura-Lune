//! Validation of paths passed from the UI before files are written or read.
//!
//! The rules (without I/O) live in `domain::paths`; this adds symlink resolution,
//! so that e.g. a `cover.png` pointing at `~/.ssh/id_rsa` does not bypass the check.

use super::error::CommandError;
use std::path::{Path, PathBuf};

/// App identifier from `tauri.conf.json`: the app's data and cache directories.
const APP_IDENTIFIER: &str = "com.auralune.player";
/// Directory the audio engine uses for AI models and the stem cache.
const APP_DIR_NAME: &str = "auralune";

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

/// App directories where writing is always allowed (data, cache, models).
pub fn app_dirs() -> Vec<PathBuf> {
    let home = home_dir();
    let xdg = |var: &str, fallback: &str| {
        std::env::var_os(var)
            .map(PathBuf::from)
            .or_else(|| home.as_ref().map(|h| h.join(fallback)))
    };
    [
        xdg("XDG_DATA_HOME", ".local/share"),
        xdg("XDG_CACHE_HOME", ".cache"),
        xdg("XDG_CONFIG_HOME", ".config"),
    ]
    .into_iter()
    .flatten()
    // `auralune`: AI models and the stem cache (audio_engine::model_manager).
    .flat_map(|base| [base.join(APP_IDENTIFIER), base.join(APP_DIR_NAME)])
    .collect()
}

/// Resolves the symlinks of the nearest existing ancestor (the target file usually
/// does not exist yet) and appends the remaining components.
///
/// Inspects entries with `symlink_metadata` so dangling symlinks are detected and rejected
/// rather than treated as missing files.
fn resolve_for_write(path: &Path) -> Result<PathBuf, CommandError> {
    let mut existing = path;
    let mut rest = Vec::new();
    loop {
        match std::fs::symlink_metadata(existing) {
            Ok(meta) => {
                let canonical = existing.canonicalize().map_err(|e| {
                    let reason = if meta.file_type().is_symlink() {
                        "dangling or unresolvable symlink"
                    } else {
                        "path cannot be resolved"
                    };
                    CommandError::validation(format!(
                        "Path not allowed {}: {} ({e})",
                        path.display(),
                        reason
                    ))
                })?;
                let mut resolved = canonical;
                for part in rest.into_iter().rev() {
                    resolved.push(part);
                }
                return Ok(resolved);
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                match (existing.parent(), existing.file_name()) {
                    (Some(parent), Some(name)) if !parent.as_os_str().is_empty() => {
                        rest.push(name.to_owned());
                        existing = parent;
                    }
                    _ => return Ok(path.to_path_buf()),
                }
            }
            Err(err) => {
                return Err(CommandError::validation(format!(
                    "Path not allowed {}: cannot inspect path ({err})",
                    path.display()
                )));
            }
        }
    }
}

/// `dir` as given, plus where it really is. Write targets are compared after symlink
/// resolution, so a home reached through a link (`/home` -> `/var/home`) needs both names.
fn with_resolved(dir: &Path) -> impl Iterator<Item = PathBuf> {
    std::iter::once(dir.to_path_buf()).chain(resolve_for_write(dir).ok())
}

/// Checks a write target chosen by the UI (exports, rendering, downloads).
pub fn ensure_writable(path: &Path) -> Result<PathBuf, CommandError> {
    ensure_writable_in(path, home_dir().as_deref(), &app_dirs())
}

/// [`ensure_writable`] for a given home and app directories, so tests need no environment changes.
pub fn ensure_writable_in(
    path: &Path,
    home: Option<&Path>,
    app_dirs: &[PathBuf],
) -> Result<PathBuf, CommandError> {
    let resolved = resolve_for_write(path)?;
    let homes: Vec<PathBuf> = home.into_iter().flat_map(with_resolved).collect();
    let homes: Vec<&Path> = homes.iter().map(PathBuf::as_path).collect();
    let roots: Vec<PathBuf> = app_dirs.iter().flat_map(|d| with_resolved(d)).collect();
    let roots: Vec<&Path> = roots.iter().map(PathBuf::as_path).collect();
    domain::paths::check_write_target(&resolved, &homes, &roots)?;
    Ok(resolved)
}

/// Checks a file whose contents will be read at the UI's request: it must exist,
/// be a regular file and (after resolving links) have one of the `extensions`.
pub fn ensure_readable(path: &Path, extensions: &[&str]) -> Result<PathBuf, CommandError> {
    let resolved = path
        .canonicalize()
        .map_err(|_| CommandError::not_found(format!("File does not exist: {}", path.display())))?;
    if !resolved.is_file() {
        return Err(CommandError::validation(format!(
            "Not a file: {}",
            path.display()
        )));
    }
    if !domain::paths::has_allowed_extension(&resolved, extensions) {
        return Err(CommandError::validation(format!(
            "Unsupported file type: {} (allowed: {})",
            path.display(),
            extensions.join(", ")
        )));
    }
    Ok(resolved)
}

/// Audio file extensions (the list shared with `domain::paths`).
pub use domain::paths::AUDIO_EXTENSIONS;

/// Image extensions for covers and wallpapers.
pub const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif"];

/// Media extensions allowed for theme wallpapers and animated backgrounds.
pub const BACKGROUND_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "mp4", "webm"];

/// Normalises an image or video extension string (`jpeg` -> `jpg`).
pub fn normalize_media_ext(ext: &str) -> Option<&'static str> {
    match ext
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => Some("png"),
        "jpg" | "jpeg" => Some("jpg"),
        "webp" => Some("webp"),
        "gif" => Some("gif"),
        "mp4" => Some("mp4"),
        "webm" => Some("webm"),
        _ => None,
    }
}

/// Maps a cover or background file extension to its MIME type.
pub fn media_mime_for_ext(ext: &str) -> Option<&'static str> {
    match normalize_media_ext(ext)? {
        "png" => Some("image/png"),
        "jpg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "mp4" => Some("video/mp4"),
        "webm" => Some("video/webm"),
        _ => None,
    }
}

/// Maps a MIME type from a data URI to its canonical file extension.
pub fn ext_for_media_mime(mime: &str) -> Option<&'static str> {
    match mime.trim().to_ascii_lowercase().as_str() {
        "image/png" => Some("png"),
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/webp" => Some("webp"),
        "image/gif" => Some("gif"),
        "video/mp4" => Some("mp4"),
        "video/webm" => Some("webm"),
        _ => None,
    }
}
