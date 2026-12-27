//! Safety rules for paths passed from the UI (pure functions, no I/O).
//!
//! The UI (WebView) can ask the backend to write or read a file at a given path.
//! These rules limit the damage if the UI code were compromised: a write cannot reach
//! system directories or hidden configuration files in the home directory
//! (e.g. `~/.bashrc`, `~/.ssh`, `~/.config/autostart`), and a read that returns contents
//! applies only to files with the expected extensions.

use crate::DomainError;
use std::borrow::Cow;
use std::path::{Component, Path, PathBuf};

/// Platform path rules for [`check_write_target_for`]. Parameterizing the flavor lets Windows
/// path rules be unit-tested on Linux CI.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PathFlavor {
    Unix,
    Windows,
}

impl PathFlavor {
    #[cfg(windows)]
    pub const CURRENT: Self = Self::Windows;
    #[cfg(not(windows))]
    pub const CURRENT: Self = Self::Unix;
}

/// System directories the app never writes to.
/// `/run/media` (mounted removable media with music) is allowed despite the `/run` prefix.
const SYSTEM_PREFIXES: &[&str] = &[
    "/etc", "/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/boot", "/proc", "/sys", "/dev",
    "/root", "/var", "/opt", "/srv", "/run",
];
const ALLOWED_UNDER_SYSTEM: &[&str] = &["/run/media"];
/// Where Fedora Atomic systems (Silverblue, Bazzite, …) keep home directories, with `/home`
/// as a symlink to it. A user's own directory below it is writable despite the `/var` prefix.
const ATOMIC_HOME_BASE: &str = "/var/home";

/// App files the UI may never overwrite, even inside the app's data directory
/// (the library database and its WAL/SHM files, and provider credential files).
const PROTECTED_FILE_PREFIXES: &[&str] = &["auralune_library.db", ".secrets.json"];

/// Subdirectories under app roots reserved for internal backend state (credentials, cookies, caches).
const PROTECTED_APP_SUBDIRS: &[&str] = &["providers"];

/// Windows device names reserved on every drive and folder (with or without an extension).
const WINDOWS_RESERVED_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Windows top-level system directories rejected on every drive root.
const WINDOWS_SYSTEM_DIRS: &[&str] = &[
    "windows",
    "program files",
    "program files (x86)",
    "programdata",
    "system volume information",
    "$recycle.bin",
    "recovery",
    "perflogs",
];

/// Strips Windows extended-length verbatim prefixes (`\\?\C:\...` → `C:\...`,
/// `\\?\UNC\server\share` → `\\server\share`).
pub fn strip_verbatim_prefix_str(s: &str) -> Cow<'_, str> {
    if let Some(rest) = s
        .strip_prefix(r"\\?\UNC\")
        .or_else(|| s.strip_prefix(r"\\?\unc\"))
    {
        return Cow::Owned(format!(r"\\{rest}"));
    }
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        return Cow::Borrowed(rest);
    }
    Cow::Borrowed(s)
}

/// Strips Windows extended-length verbatim prefixes from a [`PathBuf`].
pub fn strip_verbatim_prefix(path: PathBuf) -> PathBuf {
    match path.to_str() {
        Some(s) => match strip_verbatim_prefix_str(s) {
            Cow::Borrowed(stripped) if stripped.len() == s.len() => path,
            Cow::Borrowed(stripped) => PathBuf::from(stripped),
            Cow::Owned(stripped) => PathBuf::from(stripped),
        },
        None => path,
    }
}

/// Whether `path` looks like an absolute or verbatim Windows path (`C:\`, `C:/`, `\\server\share`,
/// or `\\?\...`).
pub fn is_windows_path(path: &str) -> bool {
    let bytes = path.as_bytes();
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return bytes[2] == b'\\' || bytes[2] == b'/';
    }
    path.starts_with(r"\\")
}

/// Whether `path` is `folder` or lies inside it. On Windows the case of the names does not matter:
/// a stored folder keeps its old spelling when it is renamed in upper or lower case only.
pub fn is_inside(path: &Path, folder: &Path) -> bool {
    if path.starts_with(folder) {
        return true;
    }
    if !cfg!(windows) {
        return false;
    }
    let upper = |part: Component<'_>| part.as_os_str().to_string_lossy().to_uppercase();
    let mut parts = path.components();
    folder.components().all(|wanted| {
        parts
            .next()
            .is_some_and(|part| upper(part) == upper(wanted))
    })
}

/// Whether `text` starts with `prefix`, whatever the case of its ASCII letters. Safe for any text:
/// slicing by the length of the prefix panics when that lands inside a character.
pub fn starts_with_ignore_ascii_case(text: &str, prefix: &str) -> bool {
    text.get(..prefix.len())
        .is_some_and(|start| start.eq_ignore_ascii_case(prefix))
}

/// Whether `raw` is a `file://` URI rather than a plain path.
pub fn has_file_scheme(raw: &str) -> bool {
    starts_with_ignore_ascii_case(raw, "file://")
}

/// Strips a `file://` URI scheme (including optional `localhost` host and the leading `/` before a
/// Windows drive letter like `file:///C:/Users/...` → `C:/Users/...`) and any Windows verbatim
/// prefix (`\\?\`).
pub fn strip_file_uri_str(raw: &str) -> Cow<'_, str> {
    let rest = if has_file_scheme(raw) {
        let after_scheme = &raw[7..];
        let after_host = if starts_with_ignore_ascii_case(after_scheme, "localhost")
            && after_scheme.as_bytes().get(9) == Some(&b'/')
        {
            &after_scheme[9..]
        } else {
            after_scheme
        };
        let bytes = after_host.as_bytes();
        if bytes.len() >= 4
            && bytes[0] == b'/'
            && bytes[1].is_ascii_alphabetic()
            && bytes[2] == b':'
            && (bytes[3] == b'/' || bytes[3] == b'\\')
        {
            &after_host[1..]
        } else {
            after_host
        }
    } else {
        raw
    };
    strip_verbatim_prefix_str(rest)
}

/// Whether a single filename segment is a reserved Windows device name (case-insensitive,
/// ignoring extensions and trailing dots/spaces).
pub fn is_windows_reserved_name(segment: &str) -> bool {
    let trimmed = segment.trim_end_matches([' ', '.']);
    let stem = trimmed
        .split('.')
        .next()
        .unwrap_or(trimmed)
        .trim_end_matches(' ');
    WINDOWS_RESERVED_NAMES
        .iter()
        .any(|reserved| reserved.eq_ignore_ascii_case(stem))
}

/// `path` with a number before its extension: `Song.opus` → `Song (2).opus`.
pub fn numbered_path(path: &Path, number: u32) -> PathBuf {
    let mut name = path.file_stem().unwrap_or_default().to_os_string();
    name.push(format!(" ({number})"));
    if let Some(extension) = path.extension() {
        name.push(".");
        name.push(extension);
    }
    path.with_file_name(name)
}

/// Checks whether `path` is an allowed write target using the current platform's rules.
///
/// `homes` holds every spelling of the user's home directory: `$HOME` as set and its
/// symlink-free form. They differ where, for example, `/home` links to `/var/home`.
///
/// - the path must be absolute and must not contain `..`,
/// - it must not overwrite protected app files (the library database, provider secrets),
/// - it must not lie in a system directory ([`SYSTEM_PREFIXES`]); the user's own home below
///   [`ATOMIC_HOME_BASE`] does not count as one,
/// - inside the home directory it must not touch a hidden entry (`~/.anything/...`),
///   unless it lies in one of the `allowed_roots` (outside reserved internal subdirs).
pub fn check_write_target(
    path: &Path,
    homes: &[&Path],
    allowed_roots: &[&Path],
) -> Result<(), DomainError> {
    check_write_target_for(PathFlavor::CURRENT, path, homes, allowed_roots)
}

/// Checks whether `path` is an allowed write target under the specified [`PathFlavor`].
pub fn check_write_target_for(
    flavor: PathFlavor,
    path: &Path,
    homes: &[&Path],
    allowed_roots: &[&Path],
) -> Result<(), DomainError> {
    match flavor {
        PathFlavor::Unix => check_write_target_unix(path, homes, allowed_roots),
        PathFlavor::Windows => check_write_target_windows(path, homes, allowed_roots),
    }
}

fn check_write_target_unix(
    path: &Path,
    homes: &[&Path],
    allowed_roots: &[&Path],
) -> Result<(), DomainError> {
    if !matches!(path.components().next(), Some(Component::RootDir)) {
        return Err(invalid(path, "path must be absolute"));
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(invalid(path, "path must not contain '..'"));
    }
    let protected = path
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(is_protected_file_name);
    if protected {
        return Err(invalid(
            path,
            "overwriting application data files is not allowed",
        ));
    }
    for root in allowed_roots {
        if let Ok(rel) = path.strip_prefix(root) {
            let in_protected_subdir = rel
                .components()
                .next()
                .and_then(|c| c.as_os_str().to_str())
                .is_some_and(|first| {
                    PROTECTED_APP_SUBDIRS
                        .iter()
                        .any(|p| p.eq_ignore_ascii_case(first))
                });
            if in_protected_subdir {
                return Err(invalid(
                    path,
                    "writing to protected application directories is not allowed",
                ));
            }
            return Ok(());
        }
    }
    let under_system = SYSTEM_PREFIXES.iter().any(|p| path.starts_with(p))
        && !ALLOWED_UNDER_SYSTEM.iter().any(|p| path.starts_with(p))
        && !is_document_portal_file(path)
        && !homes.iter().any(|home| is_in_atomic_home(path, home));
    if under_system {
        return Err(invalid(
            path,
            "writing to system directories is not allowed",
        ));
    }
    if homes.iter().any(|home| is_hidden_entry_of(path, home)) {
        return Err(invalid(
            path,
            "writing to hidden files and configuration directories is not allowed",
        ));
    }
    Ok(())
}

fn is_protected_file_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    PROTECTED_FILE_PREFIXES
        .iter()
        .any(|p| lower.starts_with(*p))
}

#[derive(Debug, PartialEq, Eq)]
struct WindowsParsedPath {
    root: String,
    segments: Vec<String>,
}

fn parse_windows_absolute_path(raw: &str) -> Option<WindowsParsedPath> {
    let stripped = strip_verbatim_prefix_str(raw);
    let normalized = stripped.replace('/', r"\");
    let bytes = normalized.as_bytes();

    // Drive-absolute: `C:\...` (reject drive-relative `C:foo`).
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'\\' {
        let root = format!("{}:", (bytes[0] as char).to_ascii_lowercase());
        let segments = normalized[3..]
            .split('\\')
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect();
        return Some(WindowsParsedPath { root, segments });
    }

    // UNC: `\\server\share\...`
    if let Some(rest) = normalized.strip_prefix(r"\\") {
        let mut parts = rest.split('\\').filter(|s| !s.is_empty());
        let server = parts.next()?;
        let share = parts.next()?;
        let root = format!(
            r"\\{}\{}",
            server.to_ascii_lowercase(),
            share.to_ascii_lowercase()
        );
        let segments = parts.map(str::to_string).collect();
        return Some(WindowsParsedPath { root, segments });
    }

    None
}

fn windows_relative_segments<'a>(
    target: &'a WindowsParsedPath,
    base: &WindowsParsedPath,
) -> Option<&'a [String]> {
    if target.root != base.root || target.segments.len() < base.segments.len() {
        return None;
    }
    let matches = base
        .segments
        .iter()
        .zip(target.segments.iter())
        .all(|(a, b)| a.eq_ignore_ascii_case(b));
    matches.then(|| &target.segments[base.segments.len()..])
}

fn check_write_target_windows(
    path: &Path,
    homes: &[&Path],
    allowed_roots: &[&Path],
) -> Result<(), DomainError> {
    let Some(raw) = path.to_str() else {
        return Err(invalid(path, "path is not valid UTF-8"));
    };
    let Some(parsed) = parse_windows_absolute_path(raw) else {
        return Err(invalid(path, "path must be absolute"));
    };
    if parsed.segments.iter().any(|s| s == "..") {
        return Err(invalid(path, "path must not contain '..'"));
    }
    for seg in &parsed.segments {
        if seg.ends_with('.') || seg.ends_with(' ') {
            return Err(invalid(
                path,
                "path segments must not end with a dot or space",
            ));
        }
        if is_windows_reserved_name(seg) {
            return Err(invalid(path, "reserved Windows device name is not allowed"));
        }
    }
    if parsed
        .segments
        .last()
        .is_some_and(|name| is_protected_file_name(name))
    {
        return Err(invalid(
            path,
            "overwriting application data files is not allowed",
        ));
    }
    for root in allowed_roots {
        let Some(root_parsed) = root.to_str().and_then(parse_windows_absolute_path) else {
            continue;
        };
        if let Some(rel) = windows_relative_segments(&parsed, &root_parsed) {
            let in_protected_subdir = rel.first().is_some_and(|first| {
                PROTECTED_APP_SUBDIRS
                    .iter()
                    .any(|p| p.eq_ignore_ascii_case(first))
            });
            if in_protected_subdir {
                return Err(invalid(
                    path,
                    "writing to protected application directories is not allowed",
                ));
            }
            return Ok(());
        }
    }
    if parsed.root.ends_with(':')
        && let Some(first) = parsed.segments.first()
        && WINDOWS_SYSTEM_DIRS
            .iter()
            .any(|d| d.eq_ignore_ascii_case(first))
    {
        return Err(invalid(
            path,
            "writing to system directories is not allowed",
        ));
    }
    for home in homes {
        let Some(home_parsed) = home.to_str().and_then(parse_windows_absolute_path) else {
            continue;
        };
        if let Some(rel) = windows_relative_segments(&parsed, &home_parsed) {
            let Some(first) = rel.first() else {
                continue;
            };
            let is_local_temp = rel.len() >= 4
                && first.eq_ignore_ascii_case("appdata")
                && rel[1].eq_ignore_ascii_case("local")
                && rel[2].eq_ignore_ascii_case("temp");
            if !is_local_temp && (first.starts_with('.') || first.eq_ignore_ascii_case("appdata")) {
                return Err(invalid(
                    path,
                    "writing to hidden files and configuration directories is not allowed",
                ));
            }
        }
    }
    Ok(())
}

/// Whether `path` is inside `home`, and `home` is a user's directory below [`ATOMIC_HOME_BASE`].
/// The base itself never qualifies, so other users' homes stay closed.
fn is_in_atomic_home(path: &Path, home: &Path) -> bool {
    let Ok(user_dir) = home.strip_prefix(ATOMIC_HOME_BASE) else {
        return false;
    };
    let mut parts = user_dir.components().peekable();
    parts.peek().is_some()
        && parts.all(|c| matches!(c, Component::Normal(_)))
        && path.starts_with(home)
}

/// Whether `path` is, or lies inside, a dot entry directly in `home`.
fn is_hidden_entry_of(path: &Path, home: &Path) -> bool {
    path.strip_prefix(home)
        .ok()
        .and_then(|rel| rel.components().next())
        .and_then(|c| c.as_os_str().to_str())
        .is_some_and(|first| first.starts_with('.'))
}

/// How many parts `path` has below the root of the XDG document portal, where a file the user
/// picked in a dialog appears to a Flatpak app that cannot reach its real location. `None` outside
/// the portal.
///
/// Apps know the root as `/run/user/<uid>/doc`. Since Flatpak 1.11 that is a link to
/// `/run/flatpak/doc`, which is what a path with its links resolved has.
fn depth_in_document_portal(path: &Path) -> Option<usize> {
    if let Ok(below_root) = path.strip_prefix("/run/flatpak/doc") {
        return Some(below_root.components().count());
    }
    let mut parts = path.strip_prefix("/run/user").ok()?.components();
    let uid = parts.next()?.as_os_str().to_str()?;
    let is_uid = uid.bytes().all(|b| b.is_ascii_digit());
    (is_uid && parts.next()?.as_os_str() == "doc").then(|| parts.count())
}

/// Whether `path` is something the user picked through the document portal (`<root>/<id>/<name>`),
/// or lies inside a folder picked that way.
fn is_document_portal_file(path: &Path) -> bool {
    depth_in_document_portal(path).is_some_and(|depth| depth >= 2)
}

/// Whether `path` is a single file that the user picked through the document portal
/// (`<root>/<id>/<name>`; a picked folder itself looks the same). The app may use only that name
/// there: a file under another name never reaches the user's folder.
pub fn is_picked_portal_file(path: &Path) -> bool {
    depth_in_document_portal(path) == Some(2)
}

/// Whether the file extension (case-insensitive) is one of `allowed`.
pub fn has_allowed_extension(path: &Path, allowed: &[&str]) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| allowed.iter().any(|a| a.eq_ignore_ascii_case(ext)))
}

/// Whether an identifier (e.g. a MusicBrainz MBID) is safe as part of a file name:
/// only letters, digits, `-` and `_`, non-empty, of reasonable length.
pub fn is_safe_file_token(token: &str) -> bool {
    !token.is_empty()
        && token.len() <= 128
        && token
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn invalid(path: &Path, reason: &str) -> DomainError {
    DomainError::Validation(format!("Path not allowed {}: {}", path.display(), reason))
}

/// Audio file extensions the app reads, tags and plays from disk.
pub const AUDIO_EXTENSIONS: &[&str] = &[
    "flac", "mp3", "ogg", "opus", "wav", "m4a", "aac", "alac", "aiff", "aif", "wv", "ape",
];

/// Start of the name of the private folder a running download writes into, inside its destination.
/// The library and the queue skip such folders: what is in them is not finished.
pub const DOWNLOAD_STAGING_PREFIX: &str = ".auralune-download-";

/// Whether a folder of this name is a download's staging folder.
pub fn is_download_staging_name(name: &std::ffi::OsStr) -> bool {
    name.to_string_lossy().starts_with(DOWNLOAD_STAGING_PREFIX)
}

/// Whether `path` is a staging folder or lies inside one.
pub fn is_in_download_staging(path: &Path) -> bool {
    path.components()
        .any(|part| is_download_staging_name(part.as_os_str()))
}

const TAG_STAGING_PREFIX: &str = ".auralune-tags-";

/// Name of the copy that takes a song's place once its new tags are written. Short, because the
/// name of the song may already be as long as the file system allows.
pub fn tag_staging_name(process: u32, sequence: u64) -> String {
    format!("{TAG_STAGING_PREFIX}{process}-{sequence}.tmp")
}

/// Whether `path` is a copy named by [`tag_staging_name`].
pub fn is_tag_staging_file(path: &Path) -> bool {
    path.file_name()
        .is_some_and(|name| name.to_string_lossy().starts_with(TAG_STAGING_PREFIX))
}

/// Additional container/playlist extensions accepted by drop and CLI playback arguments.
pub const PLAYBACK_DROP_EXTENSIONS: &[&str] = &["wave", "wma", "m3u", "m3u8", "cue"];
