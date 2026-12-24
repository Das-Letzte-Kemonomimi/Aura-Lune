//! Linux AppImage update finalization (ELF check, chmod 0755, atomic rename, detached restart).

use crate::commands::error::CommandError;
use crate::updater::{self, InstallKind};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};

pub(super) fn detect_install_kind() -> InstallKind {
    let appimage = std::env::var("APPIMAGE").ok();
    let home = crate::platform::paths::home_dir();
    let writable = appimage
        .as_deref()
        .is_some_and(|p| updater::appimage_is_writable(Path::new(p)));
    if crate::platform::env::is_flatpak() {
        InstallKind::Flatpak
    } else {
        updater::classify_install(
            appimage.as_deref(),
            home.as_deref(),
            writable,
            cfg!(debug_assertions),
        )
    }
}

pub(super) async fn prefer_bazzite() -> bool {
    tokio::fs::read_to_string("/etc/os-release")
        .await
        .map(|s| updater::check::is_bazzite_like(&s))
        .unwrap_or(false)
}

pub(super) fn validate_asset_binary(path: &Path) -> bool {
    use std::io::Read;
    let mut magic = [0u8; 4];
    std::fs::File::open(path)
        .and_then(|mut f| f.read_exact(&mut magic))
        .is_ok()
        && magic == *b"\x7fELF"
}

pub(super) async fn finalize_install(
    _kind: InstallKind,
    staging: &Path,
    target: &Path,
) -> Result<(), CommandError> {
    let check_path = staging.to_path_buf();
    let valid = tokio::task::spawn_blocking(move || validate_asset_binary(&check_path)).await?;
    if !valid {
        return Err(CommandError::validation(
            "The downloaded file is not a valid AppImage",
        ));
    }
    tokio::fs::set_permissions(staging, std::fs::Permissions::from_mode(0o755)).await?;
    tokio::fs::rename(staging, target)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to replace the AppImage file"))
}

pub(super) fn restart_target(
    _kind: InstallKind,
    home: Option<&Path>,
    appimage: Option<&str>,
) -> Option<PathBuf> {
    let launcher = home
        .map(|h| h.join(".local/bin/auralune"))
        .filter(|p| p.is_file());
    launcher.or_else(|| appimage.filter(|p| !p.is_empty()).map(PathBuf::from))
}

pub(super) fn spawn_detached_restart(
    _kind: InstallKind,
    target: &Path,
) -> Result<(), CommandError> {
    let mut cmd = crate::platform::env::host_command("sh");
    cmd.arg("-c")
        .arg("sleep 2; exec \"$0\"")
        .arg(target)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .process_group(0);
    cmd.spawn()
        .map(|_| ())
        .map_err(|e| CommandError::from(e).context("Failed to start the new version"))
}

// An AppImage is replaced as soon as it is downloaded, so quitting has nothing left to apply.
pub(super) fn session_is_ending() -> bool {
    false
}

pub(super) fn apply_on_quit(_kind: InstallKind, _target: &Path) -> Result<(), CommandError> {
    Ok(())
}

pub(super) fn cleanup_stale_update_artifacts() {
    if detect_install_kind() != InstallKind::AppImageManaged {
        return;
    }
    let Some(appimage) = std::env::var("APPIMAGE").ok().filter(|p| !p.is_empty()) else {
        return;
    };
    let stale = updater::install::staging_path(Path::new(&appimage));
    if stale.is_file() {
        let _ = std::fs::remove_file(stale);
    }
}
