//! App updates: build identity, installation kind, release checks on GitHub
//! ([`check`]) and safe AppImage installation ([`install`]).
//!
//! All releases follow the single stable release track: `releases/latest` is compared with the
//! running version via [`domain::version::is_newer`]. The pure logic (installation classification,
//! throttling decision, asset choice) is in this module and in [`check`], so it can be tested
//! without the network and without Tauri.

pub mod check;
pub mod install;
pub mod on_quit;
pub mod portable;
pub mod windows_script;

use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Path, PathBuf};

/// GitHub API base for the releases repository.
pub const GITHUB_API_BASE: &str = "https://api.github.com/repos/Das-Letzte-Kemonomimi/Aura-Lune";
/// Name of the asset with the SHA-256 checksums (`sha256sum *.AppImage`).
pub const CHECKSUMS_ASSET: &str = "SHA256SUMS";

/// Event: a background check finished (`UpdateInfo`), whether or not there is an update.
pub const UPDATE_CHECKED_EVENT: &str = "auralune://update-checked";
/// Event: download progress (`{ downloaded, total }`).
pub const UPDATE_PROGRESS_EVENT: &str = "auralune://update-progress";

/// Settings keys (the `app_settings` table).
pub const SETTING_ENABLED: &str = "update_check_enabled";
pub const SETTING_LAST_CHECKED: &str = "update_last_checked";
pub const SETTING_LAST_RESULT: &str = "update_last_result";
pub const SETTING_SKIPPED: &str = "update_skipped_version";

/// Minimum interval between non-forced checks.
pub const CHECK_INTERVAL_SECS: u64 = 6 * 60 * 60;
/// How often the background loop re-reads the wall clock and the saved last-check time. Short, so a
/// resume from suspend or a restart close to the 6 h mark is noticed within a minute.
pub const POLL_INTERVAL_SECS: u64 = 60;
/// Pause after a failed background check (offline, rate limit) before the next attempt.
pub const RETRY_AFTER_FAILURE_SECS: u64 = 15 * 60;
/// Delay of the first check after start-up, so it does not compete with the launch.
pub const STARTUP_DELAY_SECS: u64 = 5;
/// Opening the app always checks, unless this build was already checked this recently (quick re-opens).
pub const STARTUP_MIN_GAP_SECS: u64 = 5 * 60;

/// Version and commit of this build (`build.rs`).
pub const BUILD_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const BUILD_COMMIT: &str = env!("AURALUNE_BUILD_COMMIT");
pub const BUILD_CHANNEL: &str = env!("AURALUNE_BUILD_CHANNEL");

/// Windows NSIS staging filename inside `%LOCALAPPDATA%\auralune\updates\`.
pub const WINDOWS_NSIS_INSTALLER_NAME: &str = "Auralune-update-setup.exe";
/// Windows portable archive staging filename inside `%LOCALAPPDATA%\auralune\updates\`.
pub const WINDOWS_PORTABLE_ARCHIVE_NAME: &str = "Auralune-update-portable.zip";
/// Committed portable extraction directory inside the app folder.
pub const PORTABLE_STAGE_DIR_NAME: &str = ".auralune-update-stage";
/// Temporary portable extraction directory renamed into [`PORTABLE_STAGE_DIR_NAME`] on commit.
pub const PORTABLE_STAGE_TMP_NAME: &str = ".auralune-update-stage.tmp";
/// Backup directory used by the portable update helper for rollback.
pub const PORTABLE_BACKUP_DIR_NAME: &str = ".auralune-update-backup";
/// Manifest listing top-level entries managed by a portable release archive.
pub const PORTABLE_MANIFEST_NAME: &str = ".auralune-manifest.json";
/// Main Windows executable name.
pub const PORTABLE_EXE_NAME: &str = "auralune-desktop.exe";
/// Marker file placed next to the executable for portable builds.
pub const PORTABLE_MARKER_NAME: &str = ".portable";

/// Where the app was started from: decides whether it may update itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallKind {
    /// AppImage from `install.sh` (`~/.local/share/auralune/`), writable.
    AppImageManaged,
    /// AppImage started from another location or without write permission.
    AppImageOther,
    /// Windows NSIS installer (`currentUser` mode), supports in-app updates.
    WindowsNsis,
    /// Windows portable `.zip` archive (marked by `.portable`) in a writable folder, supports in-app updates.
    WindowsPortable,
    /// Windows portable archive in a read-only folder or an unmanaged release binary without markers.
    WindowsPortableReadOnly,
    /// System package (AUR, deb): updated by the package manager.
    System,
    /// Dev server / debug build.
    DevServer,
    /// Flatpak: updated by Flatpak, so the app neither checks for updates nor installs them.
    Flatpak,
}

/// Data about the running build, returned by `get_build_info`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BuildInfo {
    pub version: String,
    pub commit: String,
    pub commit_short: String,
    pub channel: String,
    pub install_kind: InstallKind,
    #[serde(default = "crate::platform::current_capabilities")]
    pub capabilities: crate::platform::PlatformCapabilities,
}

/// Short commit (7 characters) for display.
pub fn short_commit(commit: &str) -> String {
    commit.chars().take(7).collect()
}

/// Classifies the installation. `appimage` is `$APPIMAGE`, `home` is `$HOME`, `writable` says whether
/// the AppImage file can be replaced, and `debug` whether this is a debug build (dev server).
pub fn classify_install(
    appimage: Option<&str>,
    home: Option<&Path>,
    writable: bool,
    debug: bool,
) -> InstallKind {
    let Some(appimage) = appimage.filter(|p| !p.is_empty()) else {
        return if debug {
            InstallKind::DevServer
        } else {
            InstallKind::System
        };
    };
    let is_managed = Path::new(appimage)
        .parent()
        .zip(home)
        .is_some_and(|(folder, home)| folder == home.join(".local/share/auralune"));
    if is_managed && writable {
        InstallKind::AppImageManaged
    } else {
        InstallKind::AppImageOther
    }
}

/// What the files next to a Windows executable say about how it was installed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowsFolder {
    /// The portable archive, which has a marker file.
    Portable {
        writable: bool,
    },
    /// The NSIS installer, which leaves an uninstaller.
    Installed,
    Unmarked,
}

pub fn classify_windows_install(folder: WindowsFolder, debug: bool) -> InstallKind {
    match folder {
        WindowsFolder::Portable { writable: true } => InstallKind::WindowsPortable,
        WindowsFolder::Installed => InstallKind::WindowsNsis,
        WindowsFolder::Unmarked if debug => InstallKind::DevServer,
        WindowsFolder::Portable { writable: false } | WindowsFolder::Unmarked => {
            InstallKind::WindowsPortableReadOnly
        }
    }
}

/// Whether the app looks for new releases at all: not when Flatpak delivers them.
pub fn checks_for_updates(kind: InstallKind) -> bool {
    kind != InstallKind::Flatpak
}

/// Whether the app can install an update itself (managed AppImage, Windows NSIS, or writable portable).
pub fn can_self_install(kind: InstallKind) -> bool {
    matches!(
        kind,
        InstallKind::AppImageManaged | InstallKind::WindowsNsis | InstallKind::WindowsPortable
    )
}

/// File path where the updater writes the downloaded update asset.
pub fn install_target_for(
    kind: InstallKind,
    appimage: Option<&str>,
    local_app_data: Option<&Path>,
) -> Option<PathBuf> {
    let windows_file = |name| Some(local_app_data?.join("auralune").join("updates").join(name));
    match kind {
        InstallKind::AppImageManaged => appimage.map(PathBuf::from),
        InstallKind::WindowsNsis => windows_file(WINDOWS_NSIS_INSTALLER_NAME),
        InstallKind::WindowsPortable => windows_file(WINDOWS_PORTABLE_ARCHIVE_NAME),
        _ => None,
    }
}

/// The AppImage file (or Windows NSIS staging path) the installer writes to.
pub fn install_target(kind: InstallKind, appimage: Option<&str>) -> Option<PathBuf> {
    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from);
    install_target_for(kind, appimage, local_app_data.as_deref())
}

/// Whether the AppImage file is writable (needs write permission on the directory and the file itself).
pub fn appimage_is_writable(appimage: &Path) -> bool {
    let is_writable =
        |path: &Path| std::fs::metadata(path).is_ok_and(|meta| !meta.permissions().readonly());
    is_writable(appimage) && appimage.parent().is_some_and(is_writable)
}

/// Whether a file starts with `magic`, which tells a program from an error page.
pub fn file_starts_with(path: &Path, magic: &[u8]) -> bool {
    let mut head = vec![0; magic.len()];
    std::fs::File::open(path)
        .and_then(|mut file| file.read_exact(&mut head))
        .is_ok_and(|()| head == magic)
}

/// Information about the current build, from the process environment.
pub fn current_build_info() -> BuildInfo {
    BuildInfo {
        version: BUILD_VERSION.to_string(),
        commit: BUILD_COMMIT.to_string(),
        commit_short: short_commit(BUILD_COMMIT),
        channel: BUILD_CHANNEL.to_string(),
        install_kind: crate::platform::updater::detect_install_kind(),
        capabilities: crate::platform::current_capabilities(),
    }
}

/// Whether a check should run: forced, or at least [`CHECK_INTERVAL_SECS`] have passed.
/// A clock set back before the last check (`now < last`) is treated as expired.
pub fn should_check(now: u64, last_checked: Option<u64>, force: bool) -> bool {
    force || last_checked.is_none_or(|last| now < last || now - last >= CHECK_INTERVAL_SECS)
}

/// Whether the background loop should query GitHub now. `last_checked` is the persisted time of the
/// last successful check and `retry_not_before` the end of the pause after a failed attempt (in memory).
///
/// Driven by the wall clock and the persisted timestamp on purpose: a long in-process sleep uses the
/// monotonic clock, which stands still while the machine is suspended, and it knows nothing about a
/// check made before the app was restarted.
pub fn background_check_due(
    now: u64,
    last_checked: Option<u64>,
    retry_not_before: Option<u64>,
) -> bool {
    !retry_paused(now, retry_not_before) && should_check(now, last_checked, false)
}

/// Whether the pause after a failed attempt is still running.
pub fn retry_paused(now: u64, retry_not_before: Option<u64>) -> bool {
    retry_not_before.is_some_and(|until| now < until)
}

/// Whether the check made after opening the app is needed: always, except when this very build was
/// checked less than [`STARTUP_MIN_GAP_SECS`] ago, so several quick re-opens query GitHub once.
/// `has_current_result` is false right after an update (the saved result is for the old build), which
/// therefore always checks. A clock set back before the last check (`now < last`) counts as expired.
pub fn startup_check_due(now: u64, last_checked: Option<u64>, has_current_result: bool) -> bool {
    match last_checked {
        Some(last) if has_current_result && now >= last => now - last >= STARTUP_MIN_GAP_SECS,
        _ => true,
    }
}

/// Asset to download, with its checksum (when already known from the check).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateAsset {
    pub name: String,
    pub url: String,
    pub size: u64,
    /// SHA-256 from the GitHub API `digest` field (`sha256:…`), when available.
    pub sha256: Option<String>,
    /// URL of the `SHA256SUMS` asset: the fallback checksum source when `digest` is missing.
    pub checksums_url: Option<String>,
}

/// Update check result (the `auralune://update-checked` event and the cache in the settings).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateInfo {
    pub available: bool,
    pub channel: String,
    pub current_version: String,
    pub current_commit: String,
    /// Latest stable release version; also used as the "skip" key.
    pub latest_version: Option<String>,
    pub latest_commit: Option<String>,
    pub release_url: Option<String>,
    pub release_notes: Option<String>,
    pub asset: Option<UpdateAsset>,
    pub install_kind: InstallKind,
    /// Whether the app can install the update itself (`can_self_install` + an asset exists).
    pub can_install: bool,
    /// Unix time (s) of the check.
    pub checked_at: u64,
}

/// The release before the running one, which the app can go back to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PreviousRelease {
    pub version: String,
    #[serde(skip)]
    pub asset: UpdateAsset,
}

/// Whether going back from `current` should skip it, so that the older version does not announce it
/// as an update right away. A newer version that was skipped before stays the skipped one.
pub fn skips_left_version(current: &str, skipped: Option<&str>) -> bool {
    !skipped.is_some_and(|skipped| domain::version::is_newer(skipped, current).unwrap_or(false))
}

impl UpdateInfo {
    /// Whether the saved result is for this very build (after an update the cache is stale).
    pub fn matches_build(&self, version: &str, commit: &str) -> bool {
        self.current_version == version && self.current_commit == commit
    }
}
