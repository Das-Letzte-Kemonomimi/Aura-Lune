//! OS-specific update detection, verification, finalization, and detached restart.

use crate::updater::InstallKind;
use std::sync::LazyLock;

#[cfg_attr(target_os = "windows", path = "windows.rs")]
#[cfg_attr(not(target_os = "windows"), path = "linux.rs")]
mod imp;
pub use imp::{
    apply_on_quit, cleanup_stale_update_artifacts, finalize_install, prefer_bazzite,
    probe_install_kind, restart_target, session_is_ending, spawn_detached_restart,
};

/// How this app was installed. Looked up once: it tests whether the install folder is writable.
pub fn detect_install_kind() -> InstallKind {
    static KIND: LazyLock<InstallKind> = LazyLock::new(probe_install_kind);
    *KIND
}
