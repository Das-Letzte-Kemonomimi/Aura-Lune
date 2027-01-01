//! Windows NSIS & portable updater backend (PE/ZIP validation, write probe, AV-tolerant staging,
//! detached `-EncodedCommand` PowerShell helpers, and stale artifact cleanup).

use crate::commands::error::CommandError;
use crate::updater::{
    self, InstallKind, PORTABLE_BACKUP_DIR_NAME, PORTABLE_EXE_NAME, PORTABLE_MARKER_NAME,
    PORTABLE_STAGE_DIR_NAME, PORTABLE_STAGE_TMP_NAME, WINDOWS_NSIS_INSTALLER_NAME,
    WINDOWS_PORTABLE_ARCHIVE_NAME, WindowsFolder, on_quit, portable, windows_script,
};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SHUTTINGDOWN};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
const RENAME_ATTEMPTS: usize = 6;
const RENAME_BACKOFF_MS: u64 = 150;

static PROBE_SEQ: AtomicU64 = AtomicU64::new(1);

fn clean_path(path: PathBuf) -> PathBuf {
    domain::paths::strip_verbatim_prefix(path)
}

fn current_exe_path() -> Option<PathBuf> {
    std::env::current_exe().ok().map(clean_path)
}

fn current_exe_dir() -> Option<PathBuf> {
    current_exe_path().and_then(|p| p.parent().map(Path::to_path_buf))
}

fn local_app_data_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .map(clean_path)
}

fn updates_dir() -> Option<PathBuf> {
    local_app_data_dir().map(|d| d.join("auralune").join("updates"))
}

/// Written when a quit starts the update helper.
fn apply_marker_path() -> Option<PathBuf> {
    updates_dir().map(|d| d.join("applying-on-quit"))
}

fn updater_log_path() -> Option<PathBuf> {
    crate::platform::paths::log_dir()
        .map(|d| d.join("updater.log"))
        .or_else(|| updates_dir().map(|d| d.join("updater.log")))
        .map(clean_path)
}

fn resolve_powershell_exe() -> PathBuf {
    if let Some(root) = std::env::var_os("SystemRoot").filter(|v| !v.is_empty()) {
        let candidate = PathBuf::from(root)
            .join("System32")
            .join("WindowsPowerShell")
            .join("v1.0")
            .join("powershell.exe");
        if candidate.is_file() {
            return clean_path(candidate);
        }
    }
    PathBuf::from("powershell.exe")
}

/// Tests real NTFS write permissions by atomically creating and removing a unique probe file.
/// (`metadata().permissions().readonly()` ignores Windows ACLs like `Program Files`.)
fn probe_dir_writable(dir: &Path) -> bool {
    let seq = PROBE_SEQ.fetch_add(1, Ordering::Relaxed);
    let probe = dir.join(format!(
        ".auralune-write-probe-{}-{seq}",
        std::process::id()
    ));
    let created = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe);
    match created {
        Ok(file) => {
            drop(file);
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// How the app is installed right now, for the moment before it is replaced.
pub fn probe_install_kind() -> InstallKind {
    let exe_dir = current_exe_dir();
    let has_file = |name: &str| {
        exe_dir
            .as_deref()
            .is_some_and(|dir| dir.join(name).is_file())
    };
    let folder = if has_file(PORTABLE_MARKER_NAME) {
        WindowsFolder::Portable {
            writable: exe_dir.as_deref().is_some_and(probe_dir_writable),
        }
    } else if has_file("uninstall.exe") {
        WindowsFolder::Installed
    } else {
        WindowsFolder::Unmarked
    };
    updater::classify_windows_install(folder, cfg!(debug_assertions))
}

pub async fn prefer_bazzite() -> bool {
    false
}

async fn rename_with_av_retry(staging: &Path, target: &Path) -> Result<(), std::io::Error> {
    let mut last_err = None;
    for attempt in 0..RENAME_ATTEMPTS {
        if target.exists() {
            let _ = tokio::fs::remove_file(target).await;
        }
        match tokio::fs::rename(staging, target).await {
            Ok(()) => return Ok(()),
            Err(e) => last_err = Some(e),
        }
        if attempt + 1 < RENAME_ATTEMPTS {
            tokio::time::sleep(Duration::from_millis(
                RENAME_BACKOFF_MS * (attempt as u64 + 1),
            ))
            .await;
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::other("Failed to replace update file")))
}

pub async fn finalize_install(
    kind: InstallKind,
    staging: &Path,
    target: &Path,
) -> Result<(), CommandError> {
    match kind {
        InstallKind::WindowsNsis => {
            let check_path = staging.to_path_buf();
            let valid =
                tokio::task::spawn_blocking(move || portable::validate_pe_header(&check_path))
                    .await?;
            if !valid {
                return Err(CommandError::validation(
                    "The downloaded file is not a valid Windows installer executable",
                ));
            }
            if let Some(parent) = target.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }
            rename_with_av_retry(staging, target).await.map_err(|e| {
                CommandError::from(e).context("Failed to save the downloaded installer")
            })
        }
        InstallKind::WindowsPortable => {
            let exe_dir = current_exe_dir().ok_or_else(|| {
                CommandError::validation("Could not determine the portable application folder")
            })?;
            let probe_dir = exe_dir.clone();
            let writable =
                tokio::task::spawn_blocking(move || probe_dir_writable(&probe_dir)).await?;
            if !writable {
                return Err(CommandError::validation(
                    "The portable application folder is not writable",
                ));
            }
            let zip_path = staging.to_path_buf();
            tokio::task::spawn_blocking(move || {
                portable::stage_portable_archive(&zip_path, &exe_dir)
            })
            .await
            .map_err(|e| CommandError::internal(format!("Portable staging task failed: {e}")))??;
            let _ = tokio::fs::remove_file(staging).await;
            let _ = tokio::fs::remove_file(target).await;
            Ok(())
        }
        _ => Err(CommandError::validation(
            "Unsupported Windows install kind for self-update",
        )),
    }
}

/// What to start the new version with: the `~/.local/bin/auralune` launcher (handles missing FUSE),
/// the AppImage itself, or the staged Windows update payload.
pub fn restart_target(
    kind: InstallKind,
    _home: Option<&Path>,
    _appimage: Option<&str>,
) -> Option<PathBuf> {
    match kind {
        InstallKind::WindowsNsis => {
            let local_app_data = local_app_data_dir()?;
            let path = updater::install_target_for(
                InstallKind::WindowsNsis,
                None,
                Some(local_app_data.as_path()),
            )?;
            (path.is_file() && portable::validate_pe_header(&path)).then_some(path)
        }
        InstallKind::WindowsPortable => {
            let exe_dir = current_exe_dir()?;
            let stage_dir = exe_dir.join(PORTABLE_STAGE_DIR_NAME);
            let staged_exe = stage_dir.join(PORTABLE_EXE_NAME);
            (stage_dir.is_dir() && portable::validate_pe_header(&staged_exe)).then_some(stage_dir)
        }
        _ => None,
    }
}

/// Whether Windows is shutting down or signing the user out.
pub fn session_is_ending() -> bool {
    // SAFETY: takes no pointers and only reads a system metric.
    unsafe { GetSystemMetrics(SM_SHUTTINGDOWN) != 0 }
}

/// Starts a new instance in the background (in its own process group) after waiting for exit /
/// lock release so the `single-instance` lock and file handles are gone before launch.
pub fn spawn_detached_restart(kind: InstallKind, target: &Path) -> Result<(), CommandError> {
    spawn_update_helper(kind, target, true)
}

/// Starts the helper that replaces the app once it has gone, without starting it again.
pub fn apply_on_quit(kind: InstallKind, target: &Path) -> Result<(), CommandError> {
    // Before the helper starts, so an app opened again right away already leaves its files alone.
    if let Some(marker) = apply_marker_path() {
        if let Some(dir) = marker.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(&marker, b"")?;
    }
    spawn_update_helper(kind, target, false)
}

fn spawn_update_helper(
    kind: InstallKind,
    target: &Path,
    relaunch: bool,
) -> Result<(), CommandError> {
    let ps_exe = resolve_powershell_exe();
    let pid = std::process::id().to_string();
    let log_path = updater_log_path();

    let mut cmd = std::process::Command::new(ps_exe);
    cmd.arg("-NoProfile")
        .arg("-NonInteractive")
        .arg("-WindowStyle")
        .arg("Hidden")
        .env("AURALUNE_UPDATE_PID", &pid)
        .env(
            "AURALUNE_UPDATE_SKIP_LAUNCH",
            if relaunch { "0" } else { "1" },
        )
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .creation_flags(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP);

    if let Some(log) = log_path {
        cmd.env("AURALUNE_UPDATE_LOG_PATH", log);
    }

    match kind {
        InstallKind::WindowsNsis => {
            let encoded = windows_script::encode_powershell_utf16le_base64(
                windows_script::build_nsis_update_script(),
            );
            cmd.arg("-EncodedCommand").arg(encoded).env(
                "AURALUNE_UPDATE_INSTALLER",
                clean_path(target.to_path_buf()),
            );
            cmd.spawn().map(|_| ()).map_err(|e| {
                CommandError::from(e).context("Failed to launch the Windows installer")
            })
        }
        InstallKind::WindowsPortable => {
            let current_exe = current_exe_path().ok_or_else(|| {
                CommandError::validation("Could not determine the running executable path")
            })?;
            let exe_dir = current_exe.parent().map(Path::to_path_buf).ok_or_else(|| {
                CommandError::validation("Could not determine the portable application folder")
            })?;
            let stage_dir = clean_path(target.to_path_buf());
            let backup_dir = exe_dir.join(PORTABLE_BACKUP_DIR_NAME);
            let exe_path = exe_dir.join(PORTABLE_EXE_NAME);
            let encoded = windows_script::encode_powershell_utf16le_base64(
                windows_script::build_portable_update_script(),
            );
            cmd.arg("-EncodedCommand")
                .arg(encoded)
                .env("AURALUNE_UPDATE_EXE_DIR", &exe_dir)
                .env("AURALUNE_UPDATE_STAGE_DIR", &stage_dir)
                .env("AURALUNE_UPDATE_BACKUP_DIR", &backup_dir)
                .env("AURALUNE_UPDATE_EXE_PATH", &exe_path)
                .env("AURALUNE_UPDATE_CURRENT_EXE", &current_exe);
            cmd.spawn().map(|_| ()).map_err(|e| {
                CommandError::from(e).context("Failed to launch the portable update helper")
            })
        }
        _ => Err(CommandError::validation(
            "Unsupported Windows install kind for update restart",
        )),
    }
}

pub fn cleanup_stale_update_artifacts() {
    if let Some(marker) = apply_marker_path() {
        // The helper of the last quit may still be replacing the app from these files.
        if on_quit::apply_may_be_running(&marker) {
            return;
        }
        let _ = std::fs::remove_file(marker);
    }

    if let Some(dir) = updates_dir() {
        for name in [
            WINDOWS_NSIS_INSTALLER_NAME,
            &format!("{WINDOWS_NSIS_INSTALLER_NAME}.update"),
            WINDOWS_PORTABLE_ARCHIVE_NAME,
            &format!("{WINDOWS_PORTABLE_ARCHIVE_NAME}.update"),
        ] {
            let path = dir.join(name);
            if path.is_file() {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    if probe_install_kind() == InstallKind::WindowsPortable
        && let Some(exe_dir) = current_exe_dir()
    {
        for name in [
            PORTABLE_STAGE_DIR_NAME,
            PORTABLE_STAGE_TMP_NAME,
            PORTABLE_BACKUP_DIR_NAME,
        ] {
            let dir = exe_dir.join(name);
            if dir.is_dir() {
                let _ = std::fs::remove_dir_all(dir);
            }
        }
    }
}
