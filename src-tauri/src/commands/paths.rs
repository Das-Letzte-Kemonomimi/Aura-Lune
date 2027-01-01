//! Validation of paths passed from the UI before files are written or read.
//!
//! The rules (without I/O) live in `domain::paths`; this adds symlink resolution,
//! so that e.g. a `cover.png` pointing at `~/.ssh/id_rsa` does not bypass the check.

use super::error::CommandError;
pub use crate::platform::paths::{app_dirs, home_dir};
use std::path::{Path, PathBuf};

/// [`metadata::fs_util::resolve_for_write`] with an error for the UI.
fn resolve_for_write(path: &Path) -> Result<PathBuf, CommandError> {
    metadata::fs_util::resolve_for_write(path)
        .map_err(|e| CommandError::validation(format!("Path not allowed {}: {e}", path.display())))
}

/// Where `path` really is, without the `\\?\` that Windows puts in front.
pub fn real_path(path: &Path) -> std::io::Result<PathBuf> {
    path.canonicalize()
        .map(domain::paths::strip_verbatim_prefix)
}

/// [`real_path`], or `path` itself when it leads nowhere.
pub fn real_path_or_given(path: &Path) -> PathBuf {
    real_path(path).unwrap_or_else(|_| path.to_path_buf())
}

/// Whether an address leads to the web rather than to a file or a provider.
pub fn is_web_url(address: &str) -> bool {
    address.starts_with("http://") || address.starts_with("https://")
}

/// `dir` as given, plus where it really is. Write targets are compared after symlink
/// resolution, so a home reached through a link (`/home` -> `/var/home`) needs both names.
fn with_resolved(dir: &Path) -> impl Iterator<Item = PathBuf> + use<> {
    std::iter::once(dir.to_path_buf()).chain(resolve_for_write(dir).ok())
}

fn same_path_for_handle_check(a: &Path, b: &Path) -> bool {
    let (a, b) = (real_path_or_given(a), real_path_or_given(b));
    if crate::platform::paths::REQUIRES_HANDLE_RELEASE_BEFORE_WRITE {
        a.to_string_lossy()
            .replace('/', r"\")
            .eq_ignore_ascii_case(&b.to_string_lossy().replace('/', r"\"))
    } else {
        a == b
    }
}

/// Captured playback state when releasing GStreamer's file handle before a tag write or rename.
pub struct ReleasedEngineHandle {
    prev_state: domain::PlaybackState,
    prev_pos: std::time::Duration,
    original_path: PathBuf,
}

impl ReleasedEngineHandle {
    /// Reloads the audio file (at `new_path`, or the original path for in-place tag edits),
    /// seeks back to the saved position, and resumes playback if it was playing.
    pub fn restore(self, engine: &audio_engine::AudioEngine, new_path: Option<&Path>) {
        let target = new_path.unwrap_or(&self.original_path);
        let uri = audio_engine::uri::media_uri(&target.to_string_lossy());
        if engine.load_uri(&uri).is_err() {
            return;
        }
        if !self.prev_pos.is_zero() {
            let _ = engine.seek(self.prev_pos);
        }
        match self.prev_state {
            domain::PlaybackState::Playing => {
                let _ = engine.play_with_fade(false);
            }
            domain::PlaybackState::Paused => {
                let _ = engine.pause();
            }
            domain::PlaybackState::Stopped => {}
        }
    }
}

/// On platforms where open files cannot be modified or renamed (Windows), stops GStreamer if it
/// currently holds `target`, returning a handle to resume after the write succeeds.
pub fn release_engine_handle_if_needed(
    engine: &audio_engine::AudioEngine,
    target: &Path,
) -> Option<ReleasedEngineHandle> {
    if !crate::platform::paths::REQUIRES_HANDLE_RELEASE_BEFORE_WRITE {
        return None;
    }
    let active_path = crate::media_protocol::engine_local_track_path(engine)?;
    if !same_path_for_handle_check(&active_path, target) {
        return None;
    }
    let prev_state = engine.state();
    if prev_state == domain::PlaybackState::Stopped {
        return None;
    }
    let prev_pos = engine.position().unwrap_or_default();
    let _ = engine.stop();
    Some(ReleasedEngineHandle {
        prev_state,
        prev_pos,
        original_path: active_path,
    })
}

/// Checks a write target chosen by the UI (exports, rendering, downloads).
///
/// Refuses a name beside a single file from the Flatpak document portal: the app could write it, but
/// it would never reach the user's folder. A temporary file that is renamed to the picked name does.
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
    if domain::paths::is_picked_portal_file(&resolved) && is_beside_the_picked_file(&resolved) {
        return Err(CommandError::validation(
            "Flatpak lets the app use only the picked file here, not another name beside it",
        ));
    }
    Ok(resolved)
}

/// Whether the folder of `target` holds a file, but not `target`. For a single file from the
/// document portal this means that the user picked that other file.
pub fn is_beside_the_picked_file(target: &Path) -> bool {
    let holds_a_file = || {
        let entries = target.parent().and_then(|folder| folder.read_dir().ok());
        entries.is_some_and(|mut entries| entries.next().is_some())
    };
    !target.exists() && holds_a_file()
}

/// [`ensure_writable`] for a file that is saved under a numbered name when `chosen` is taken.
/// Refuses the names where that would put the file somewhere the user does not expect.
pub fn ensure_exportable(chosen: &Path) -> Result<PathBuf, CommandError> {
    let resolved = ensure_writable(chosen)?;
    if chosen.is_symlink() {
        return Err(CommandError::validation("The target is a link"));
    }
    if resolved.is_dir() {
        return Err(CommandError::validation("The target is a folder"));
    }
    Ok(resolved)
}

/// `written` with its folder spelled as in `chosen`, if that is the same folder. The library knows
/// a song by the path of its folder, which can lead through a link that [`ensure_writable`]
/// resolved.
pub fn in_chosen_folder(chosen: &Path, written: PathBuf) -> PathBuf {
    let folder = chosen.parent().and_then(|folder| real_path(folder).ok());
    match written.file_name() {
        Some(name) if folder.as_deref() == written.parent() => chosen.with_file_name(name),
        _ => written,
    }
}

/// Checks a file whose contents will be read at the UI's request: it must exist,
/// be a regular file and (after resolving links) have one of the `extensions`.
pub fn ensure_readable(path: &Path, extensions: &[&str]) -> Result<PathBuf, CommandError> {
    let resolved = real_path(path)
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

/// [`ensure_readable`] for an audio file, given by its path or `file://` address.
pub fn readable_audio(address: &str) -> Result<PathBuf, CommandError> {
    ensure_readable(&audio_engine::uri::local_path(address), AUDIO_EXTENSIONS)
}

/// [`ensure_writable`] for async commands: resolving links reads the disk, which can be slow on
/// network drives.
pub async fn ensure_writable_async(path: impl Into<PathBuf>) -> Result<PathBuf, CommandError> {
    let path = path.into();
    tokio::task::spawn_blocking(move || ensure_writable(&path)).await?
}

/// [`ensure_readable`] for async commands.
pub async fn ensure_readable_async(
    path: impl Into<PathBuf>,
    extensions: &'static [&'static str],
) -> Result<PathBuf, CommandError> {
    let path = path.into();
    tokio::task::spawn_blocking(move || ensure_readable(&path, extensions)).await?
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
