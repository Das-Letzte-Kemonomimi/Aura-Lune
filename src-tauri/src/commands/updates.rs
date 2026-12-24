//! App updates: build info, release checks, AppImage installation and restart.
//!
//! GitHub requests go only from Rust (the WebView CSP blocks them in the frontend). All builds
//! check the single stable release track (`releases/latest`).

use crate::AppState;
use crate::commands::error::CommandError;
use crate::updater::check::{self, CheckContext};
use crate::updater::on_quit::PendingUpdate;
use crate::updater::{
    self, BuildInfo, GITHUB_API_BASE, SETTING_LAST_CHECKED, SETTING_LAST_RESULT, UpdateInfo,
    install,
};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use storage::Database;
use tauri::{AppHandle, State};
use tracing::warn;

/// Timeout of a single GitHub API request.
const API_TIMEOUT: Duration = Duration::from_secs(20);
/// Timeout for downloading `SHA256SUMS`.
const CHECKSUMS_TIMEOUT: Duration = Duration::from_secs(30);

static INSTALLING: AtomicBool = AtomicBool::new(false);
static PENDING: PendingUpdate = PendingUpdate::new();

pub(crate) fn is_installing() -> bool {
    INSTALLING.load(Ordering::SeqCst)
}

/// Whether an update is being installed now or will be when the app quits.
pub(crate) fn is_update_waiting() -> bool {
    is_installing() || PENDING.is_staged()
}

/// Releases the install-in-progress flag on errors and panics too.
struct InstallGuard;

impl InstallGuard {
    fn acquire() -> Result<Self, CommandError> {
        INSTALLING
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| Self)
            .map_err(|_| CommandError::validation("An update is already being installed"))
    }
}

impl Drop for InstallGuard {
    fn drop(&mut self) {
        INSTALLING.store(false, Ordering::SeqCst);
    }
}

pub(crate) fn unix_now() -> u64 {
    crate::clock::since_epoch().as_secs()
}

fn current_install_target(build: &BuildInfo) -> Option<std::path::PathBuf> {
    updater::install_target(
        build.install_kind,
        std::env::var("APPIMAGE").ok().as_deref(),
    )
}

/// Version, commit, channel and installation kind of the running app.
#[tauri::command]
pub async fn get_build_info() -> Result<BuildInfo, CommandError> {
    Ok(tokio::task::spawn_blocking(updater::current_build_info).await?)
}

pub(crate) async fn cached_info(db: &Database, build: &BuildInfo) -> Option<UpdateInfo> {
    let raw = db.get_app_setting(SETTING_LAST_RESULT).await.ok()??;
    let info: UpdateInfo = serde_json::from_str(&raw).ok()?;
    // After an update or a change of installation kind, the saved result is not for this build.
    (info.matches_build(&build.version, &build.commit) && info.install_kind == build.install_kind)
        .then_some(info)
}

/// Checks for an update. Without `force`, a result from the last 6 h comes from the cache (no network).
pub async fn perform_check(db: &Database, force: bool) -> Result<UpdateInfo, CommandError> {
    let build = tokio::task::spawn_blocking(updater::current_build_info).await?;
    if !updater::checks_for_updates(build.install_kind) {
        return Err(CommandError::validation(
            "Flatpak updates this app: use your software centre or `flatpak update`",
        ));
    }
    let now = unix_now();
    let last_checked = db
        .get_app_setting(SETTING_LAST_CHECKED)
        .await?
        .and_then(|v| v.parse::<u64>().ok());
    if !updater::should_check(now, last_checked, force)
        && let Some(info) = cached_info(db, &build).await
    {
        return Ok(info);
    }

    let prefer_bazzite = crate::platform::updater::prefer_bazzite().await;
    let client =
        metadata::http::build_client(API_TIMEOUT).map_err(metadata::MetadataError::from)?;
    let ctx = CheckContext {
        api_base: GITHUB_API_BASE,
        channel: &build.channel,
        version: &build.version,
        commit: &build.commit,
        install_kind: build.install_kind,
        prefer_bazzite,
        now,
    };
    let info = check::check_release(&client, &ctx).await?;
    db.set_app_setting(SETTING_LAST_CHECKED, &now.to_string())
        .await?;
    db.set_app_setting(SETTING_LAST_RESULT, &serde_json::to_string(&info)?)
        .await?;
    Ok(info)
}

/// The last saved check result (no network), to show the badge right after start-up.
#[tauri::command]
pub async fn get_cached_update_info(
    state: State<'_, AppState>,
) -> Result<Option<UpdateInfo>, CommandError> {
    let build = tokio::task::spawn_blocking(updater::current_build_info).await?;
    Ok(cached_info(&state.db, &build).await)
}

#[tauri::command]
pub async fn check_for_update(
    force: bool,
    state: State<'_, AppState>,
) -> Result<UpdateInfo, CommandError> {
    perform_check(&state.db, force).await
}

/// Downloads, verifies (SHA-256) and replaces/stages the update for self-updating installations.
#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let build = tokio::task::spawn_blocking(|| BuildInfo {
        install_kind: crate::platform::updater::probe_install_kind(),
        ..updater::current_build_info()
    })
    .await?;
    if !updater::can_self_install(build.install_kind) {
        return Err(CommandError::validation(
            "Automatic updates are only supported for managed AppImage, Windows installer, or writable Windows portable builds",
        ));
    }
    let target = current_install_target(&build).ok_or_else(|| {
        CommandError::validation("Could not determine the update target path for this installation")
    })?;
    let _guard = InstallGuard::acquire()?;

    // Forced check: confirm the latest release and asset metadata right before downloading.
    let info = perform_check(&state.db, true).await?;
    let asset = info
        .asset
        .as_ref()
        .filter(|_| info.available)
        .ok_or_else(|| CommandError::validation("No update available to install"))?;
    let client =
        metadata::http::build_client(CHECKSUMS_TIMEOUT).map_err(metadata::MetadataError::from)?;
    let sha256 = check::resolve_sha256(&client, asset).await?;
    install::download_and_replace(&app, build.install_kind, asset, &sha256, &target).await?;
    PENDING.staged(build.install_kind);
    Ok(())
}

/// Quits the app the normal way (queue and volume saved in `RunEvent::Exit`) and starts
/// the new version or update helper.
#[tauri::command]
pub async fn restart_after_update(app: AppHandle) -> Result<(), CommandError> {
    if is_installing() {
        return Err(CommandError::validation(
            "An update is still being installed",
        ));
    }
    tokio::task::spawn_blocking(|| {
        let build = updater::current_build_info();
        let home = crate::platform::paths::home_dir();
        let appimage = current_install_target(&build).map(|p| p.to_string_lossy().into_owned());
        let target =
            install::restart_target(build.install_kind, home.as_deref(), appimage.as_deref())
                .ok_or_else(|| {
                    CommandError::validation("No staged update or launcher was found to restart")
                })?;
        install::spawn_detached_restart(build.install_kind, &target)
    })
    .await??;
    PENDING.handed_over();
    app.exit(0);
    Ok(())
}

/// Called while the app quits: applies a downloaded update that still waits, without reopening.
pub(crate) fn apply_pending_on_quit() {
    let session_ending = crate::platform::updater::session_is_ending();
    let Some(kind) = PENDING.take_on_quit(session_ending, is_installing()) else {
        return;
    };
    let Some(target) = install::restart_target(kind, None, None) else {
        warn!("The downloaded update is gone; nothing to apply on quit");
        return;
    };
    if let Err(e) = crate::platform::updater::apply_on_quit(kind, &target) {
        warn!("Failed to apply the update on quit: {}", e);
    }
}
