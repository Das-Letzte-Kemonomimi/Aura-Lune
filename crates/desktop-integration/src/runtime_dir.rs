//! Auralune's private runtime directory for IPC files (Waybar status, FIFO, socket).
//!
//! IPC files must not live directly in the shared `/tmp`: another system user could
//! create `/tmp/auralune.json` or the socket first and hijack or block the channel.
//! So they all go to `$XDG_RUNTIME_DIR/auralune/` (usually `/run/user/<uid>/auralune`),
//! or to `/tmp/auralune-<uid>/` when `XDG_RUNTIME_DIR` is not set. The directory has mode `0700`
//! and is verified (owner, not a link, no access for others) before every use.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

// Shared with `audio_engine::model_manager`, whose last-resort data directory follows the same rule.
pub use audio_engine::private_dir::{current_uid, ensure_private_dir};

/// File name of the Waybar status in the runtime directory.
pub const WAYBAR_STATUS_FILE: &str = "auralune.json";
/// Name of the control FIFO in the runtime directory.
pub const CONTROL_FIFO_FILE: &str = "ctl";
/// Name of the control Unix socket in the runtime directory.
pub const CONTROL_SOCKET_FILE: &str = "auralune.sock";

static RUNTIME_DIR_CACHE: OnceLock<PathBuf> = OnceLock::new();

/// Path of the runtime directory (without creating it).
pub fn runtime_dir_path() -> PathBuf {
    if let Some(cached) = RUNTIME_DIR_CACHE.get() {
        return cached.clone();
    }
    resolve_runtime_dir_path()
}

fn resolve_runtime_dir_path() -> PathBuf {
    match std::env::var_os("XDG_RUNTIME_DIR") {
        Some(dir) if !dir.is_empty() && Path::new(&dir).is_absolute() => {
            PathBuf::from(dir).join("auralune")
        }
        _ => {
            let uid = current_uid().unwrap_or(0);
            std::env::temp_dir().join(format!("auralune-{uid}"))
        }
    }
}

/// Creates (if needed) and verifies the private runtime directory (cached once verified).
pub fn ensure_runtime_dir() -> io::Result<PathBuf> {
    if let Some(dir) = RUNTIME_DIR_CACHE.get() {
        return Ok(dir.clone());
    }
    let dir = resolve_runtime_dir_path();
    ensure_private_dir(&dir)?;
    Ok(RUNTIME_DIR_CACHE.get_or_init(|| dir).clone())
}

/// Full path of the Waybar status file.
pub fn waybar_status_path() -> PathBuf {
    runtime_dir_path().join(WAYBAR_STATUS_FILE)
}

/// Full path of the control FIFO.
pub fn control_fifo_path() -> PathBuf {
    runtime_dir_path().join(CONTROL_FIFO_FILE)
}

/// Full path of the control Unix socket.
pub fn control_socket_path() -> PathBuf {
    runtime_dir_path().join(CONTROL_SOCKET_FILE)
}
