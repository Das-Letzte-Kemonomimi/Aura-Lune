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

pub fn detect_install_kind() -> InstallKind {
    imp::detect_install_kind()
}

pub async fn prefer_bazzite() -> bool {
    imp::prefer_bazzite().await
}

pub fn validate_asset_binary(path: &Path) -> bool {
    imp::validate_asset_binary(path)
}

pub async fn finalize_install(staging: &Path, target: &Path) -> Result<(), CommandError> {
    imp::finalize_install(staging, target).await
}

pub fn restart_target(home: Option<&Path>, appimage: Option<&str>) -> Option<PathBuf> {
    imp::restart_target(home, appimage)
}

pub fn spawn_detached_restart(target: &Path) -> Result<(), CommandError> {
    imp::spawn_detached_restart(target)
}
