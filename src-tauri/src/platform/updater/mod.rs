//! OS-specific update detection, verification, finalization, and detached restart façade.

use crate::commands::error::CommandError;
use crate::updater::InstallKind;
use std::path::{Path, PathBuf};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

/// How this app was installed. Looked up once: it tests whether the install folder is writable.
pub fn detect_install_kind() -> InstallKind {
    static KIND: std::sync::OnceLock<InstallKind> = std::sync::OnceLock::new();
    *KIND.get_or_init(imp::detect_install_kind)
}

/// [`detect_install_kind`] as it is right now, for the moment before the app is replaced.
pub fn probe_install_kind() -> InstallKind {
    imp::detect_install_kind()
}

pub async fn prefer_bazzite() -> bool {
    imp::prefer_bazzite().await
}

pub fn validate_asset_binary(path: &Path) -> bool {
    imp::validate_asset_binary(path)
}

pub async fn finalize_install(
    kind: InstallKind,
    staging: &Path,
    target: &Path,
) -> Result<(), CommandError> {
    imp::finalize_install(kind, staging, target).await
}

pub fn restart_target(
    kind: InstallKind,
    home: Option<&Path>,
    appimage: Option<&str>,
) -> Option<PathBuf> {
    imp::restart_target(kind, home, appimage)
}

pub fn spawn_detached_restart(kind: InstallKind, target: &Path) -> Result<(), CommandError> {
    imp::spawn_detached_restart(kind, target)
}

/// Whether the OS is shutting down or signing the user out.
pub fn session_is_ending() -> bool {
    imp::session_is_ending()
}

/// Starts the helper that replaces the app once it has gone, without starting it again.
pub fn apply_on_quit(kind: InstallKind, target: &Path) -> Result<(), CommandError> {
    imp::apply_on_quit(kind, target)
}

pub fn cleanup_stale_update_artifacts() {
    imp::cleanup_stale_update_artifacts()
}
