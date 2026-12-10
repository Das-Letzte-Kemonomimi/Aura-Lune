//! Safety rules for paths passed from the UI (pure functions, no I/O).
//!
//! The UI (WebView) can ask the backend to write or read a file at a given path.
//! These rules limit the damage if the UI code were compromised: a write cannot reach
//! system directories or hidden configuration files in the home directory
//! (e.g. `~/.bashrc`, `~/.ssh`, `~/.config/autostart`), and a read that returns contents
//! applies only to files with the expected extensions.

use crate::DomainError;
use std::path::{Component, Path};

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

/// Checks whether `path` is an allowed write target.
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
    if !path.is_absolute() {
        return Err(invalid(path, "path must be absolute"));
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(invalid(path, "path must not contain '..'"));
    }
    let protected = path
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|name| PROTECTED_FILE_PREFIXES.iter().any(|p| name.starts_with(p)));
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
                .is_some_and(|first| PROTECTED_APP_SUBDIRS.contains(&first));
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

/// Whether `path` is inside the XDG document portal (`/run/user/<uid>/doc/…`), where a file the
/// user picked in a dialog appears to a Flatpak app that cannot reach its real location.
fn is_document_portal_file(path: &Path) -> bool {
    let Ok(below_user) = path.strip_prefix("/run/user") else {
        return false;
    };
    let mut parts = below_user.components().map(|c| c.as_os_str().to_str());
    let is_uid = parts
        .next()
        .flatten()
        .is_some_and(|uid| uid.bytes().all(|b| b.is_ascii_digit()));
    is_uid && parts.next() == Some(Some("doc")) && parts.next().is_some()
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

/// Additional container/playlist extensions accepted by drop and CLI playback arguments.
pub const PLAYBACK_DROP_EXTENSIONS: &[&str] = &["wave", "wma", "m3u", "m3u8", "cue"];
