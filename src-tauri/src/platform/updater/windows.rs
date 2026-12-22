//! Windows NSIS updater backend (PE `MZ` check, staging move, detached PowerShell launch).

use crate::commands::error::CommandError;
use crate::updater::{self, InstallKind};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const DETACHED_PROCESS: u32 = 0x0000_0008;
const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;

pub(super) fn detect_install_kind() -> InstallKind {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf));
    let has_portable_marker = exe_dir
        .as_deref()
        .is_some_and(|d| d.join(".portable").is_file());
    let has_uninstaller = exe_dir
        .as_deref()
        .is_some_and(|d| d.join("uninstall.exe").is_file());
    updater::classify_windows_install(has_portable_marker, has_uninstaller, cfg!(debug_assertions))
}

pub(super) async fn prefer_bazzite() -> bool {
    false
}

pub(super) fn validate_asset_binary(path: &Path) -> bool {
    use std::io::Read;
    let mut magic = [0u8; 2];
    std::fs::File::open(path)
        .and_then(|mut f| f.read_exact(&mut magic))
        .is_ok()
        && magic == *b"MZ"
}

pub(super) async fn finalize_install(staging: &Path, target: &Path) -> Result<(), CommandError> {
    let check_path = staging.to_path_buf();
    let valid = tokio::task::spawn_blocking(move || validate_asset_binary(&check_path)).await?;
    if !valid {
        return Err(CommandError::validation(
            "The downloaded file is not a valid Windows installer executable",
        ));
    }
    if let Some(parent) = target.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    if target.exists() {
        let _ = tokio::fs::remove_file(target).await;
    }
    tokio::fs::rename(staging, target)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to save the downloaded installer"))
}

pub(super) fn restart_target(_home: Option<&Path>, _appimage: Option<&str>) -> Option<PathBuf> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)?;
    let path = updater::install_target_for(
        InstallKind::WindowsNsis,
        None,
        Some(local_app_data.as_path()),
    )?;
    path.is_file().then_some(path)
}

pub(super) fn spawn_detached_restart(target: &Path) -> Result<(), CommandError> {
    let mut cmd = std::process::Command::new("powershell.exe");
    // Pass the installer path via env var so spaces, quotes or `$` never break command parsing.
    cmd.args([
        "-NoProfile",
        "-WindowStyle",
        "Hidden",
        "-Command",
        "Start-Sleep -Seconds 2; Start-Process -FilePath $env:AURALUNE_UPDATE_INSTALLER",
    ])
    .env("AURALUNE_UPDATE_INSTALLER", target)
    .stdin(std::process::Stdio::null())
    .stdout(std::process::Stdio::null())
    .stderr(std::process::Stdio::null())
    .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    cmd.spawn()
        .map(|_| ())
        .map_err(|e| CommandError::from(e).context("Failed to launch the Windows installer"))
}
