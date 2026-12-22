//! Private per-user directories for files that must not live in shared temp locations.

use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};

#[cfg(unix)]
mod unix;
#[cfg(unix)]
use unix as imp;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows as imp;

/// UID of the current process on Unix, or `None` on Windows.
pub fn current_uid() -> Option<u32> {
    imp::current_uid()
}

/// Creates (if needed) and verifies that `dir` is a real directory owned/private to the user.
pub fn ensure_private_dir(dir: &Path) -> io::Result<()> {
    imp::ensure_private_dir(dir)
}

/// Last-resort base directory for app data when standard user env vars are unset.
///
/// Resolved once per process so that every caller sees the same directory.
pub fn fallback_base_dir() -> PathBuf {
    imp::fallback_base_dir()
}

/// Picks a fallback base directory from the optional runtime dir and `temp_root`.
pub fn resolve_fallback_base_dir(xdg_runtime_dir: Option<OsString>, temp_root: &Path) -> PathBuf {
    imp::resolve_fallback_base_dir(xdg_runtime_dir, temp_root)
}
