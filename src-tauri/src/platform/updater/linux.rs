//! Linux AppImage update finalization (ELF check, chmod 0755, atomic rename, detached restart).

use crate::commands::error::CommandError;
use crate::updater::{self, InstallKind};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};

/// How the app is installed right now, for the moment before it is replaced.
pub fn probe_install_kind() -> InstallKind {
    if crate::platform::env::is_flatpak() {
        return InstallKind::Flatpak;
    }
    let appimage = std::env::var("APPIMAGE").ok();
    updater::classify_install(
        appimage.as_deref(),
        crate::platform::paths::home_dir().as_deref(),
        appimage
            .as_deref()
            .is_some_and(|path| updater::appimage_is_writable(Path::new(path))),
        cfg!(debug_assertions),
    )
}

pub async fn prefer_bazzite() -> bool {
    tokio::fs::read_to_string("/etc/os-release")
        .await
        .is_ok_and(|s| updater::check::is_bazzite_like(&s))
}

pub async fn finalize_install(
    _kind: InstallKind,
    staging: &Path,
    target: &Path,
) -> Result<(), CommandError> {
    let file = staging.to_path_buf();
    // A type 2 AppImage is an ELF file.
    let valid =
        tokio::task::spawn_blocking(move || updater::file_starts_with(&file, b"\x7fELF")).await?;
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

/// What to start the new version with: the `~/.local/bin/auralune` launcher (handles missing FUSE),
/// the AppImage itself, or the staged Windows update payload.
pub fn restart_target(
    _kind: InstallKind,
    home: Option<&Path>,
    appimage: Option<&str>,
) -> Option<PathBuf> {
    let launcher = home
        .map(|h| h.join(".local/bin/auralune"))
        .filter(|p| p.is_file());
    launcher.or_else(|| appimage.filter(|p| !p.is_empty()).map(PathBuf::from))
}

/// Starts a new instance in the background (in its own process group) after waiting for exit /
/// lock release so the `single-instance` lock and file handles are gone before launch.
pub fn spawn_detached_restart(_kind: InstallKind, target: &Path) -> Result<(), CommandError> {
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

/// Nobody asks: an AppImage is replaced as soon as it is downloaded, so quitting has nothing left to
/// apply.
pub fn session_is_ending() -> bool {
    false
}

/// Starts the helper that replaces the app once it has gone, without starting it again.
pub fn apply_on_quit(_kind: InstallKind, _target: &Path) -> Result<(), CommandError> {
    Ok(())
}

pub fn cleanup_stale_update_artifacts() {
    if probe_install_kind() != InstallKind::AppImageManaged {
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
