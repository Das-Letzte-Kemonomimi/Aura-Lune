//! Private per-user directories for files that must not live in shared temp locations.

use std::path::PathBuf;
use std::sync::LazyLock;

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub use unix::{current_uid, ensure_private_dir, resolve_fallback_base_dir};

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::{current_uid, ensure_private_dir, resolve_fallback_base_dir};

/// Last-resort base directory for app data when the usual environment variables are not set.
///
/// Resolved once per process so that every caller sees the same directory.
pub fn fallback_base_dir() -> PathBuf {
    static DIR: LazyLock<PathBuf> = LazyLock::new(|| {
        resolve_fallback_base_dir(std::env::var_os("XDG_RUNTIME_DIR"), &std::env::temp_dir())
    });
    DIR.clone()
}
