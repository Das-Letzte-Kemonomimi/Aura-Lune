//! Windows per-user directory helpers (`%LOCALAPPDATA%\auralune`).

use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

static FALLBACK_BASE_CACHE: OnceLock<PathBuf> = OnceLock::new();

pub fn current_uid() -> Option<u32> {
    None
}

/// Ensures `dir` exists and is a real directory (not a symlink/reparse point).
pub fn ensure_private_dir(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let meta = fs::symlink_metadata(dir)?;
    if !meta.file_type().is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            format!("{} is not a directory", dir.display()),
        ));
    }
    Ok(())
}

pub fn fallback_base_dir() -> PathBuf {
    FALLBACK_BASE_CACHE
        .get_or_init(|| resolve_fallback_base_dir(None, &std::env::temp_dir()))
        .clone()
}

pub fn resolve_fallback_base_dir(_xdg_runtime_dir: Option<OsString>, temp_root: &Path) -> PathBuf {
    if let Some(local) = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
        let dir = PathBuf::from(local).join("auralune");
        if ensure_private_dir(&dir).is_ok() {
            return dir;
        }
    }
    let dir = temp_root.join("auralune");
    let _ = ensure_private_dir(&dir);
    dir
}
