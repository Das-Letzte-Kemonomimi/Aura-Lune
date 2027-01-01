//! App updates: build info, release checks, AppImage installation and restart.
//!
//! GitHub requests go only from Rust (the WebView CSP blocks them in the frontend). All builds
//! check the single stable release track (`releases/latest`). Going back to the previous release uses
//! the same download, checksum and restart.

use crate::AppState;
use crate::commands::error::CommandError;
use crate::commands::maintenance::ensure_can_restart;
use crate::commands::maintenance::safety_copies::make_copy_before_downgrade;
use crate::updater::check::{self, CheckContext};
use crate::updater::on_quit::PendingUpdate;
use crate::updater::{
    self, BuildInfo, GITHUB_API_BASE, PreviousRelease, SETTING_LAST_CHECKED, SETTING_LAST_RESULT,
    SETTING_SKIPPED, UpdateAsset, UpdateInfo, install,
};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use storage::Database;
use storage::schema::OLDEST_COMPATIBLE_RELEASE;
use tauri::{AppHandle, Manager, State};
use tracing::{info, warn};

/// Timeout of a single GitHub API request.
const API_TIMEOUT: Duration = Duration::from_secs(20);
/// Timeout for downloading `SHA256SUMS`.
const CHECKSUMS_TIMEOUT: Duration = Duration::from_secs(30);

static INSTALLING: AtomicBool = AtomicBool::new(false);
static PENDING: PendingUpdate = PendingUpdate::new();
/// An older version is in place. Unlike an update, it may not understand a job left for the restart.
static OLDER_VERSION_READY: AtomicBool = AtomicBool::new(false);

pub(crate) fn is_installing() -> bool {
    INSTALLING.load(Ordering::SeqCst)
}

/// Whether an update is being installed now or will be when the app quits, or whether the next
/// start is one of an older version.
pub(crate) fn is_update_waiting() -> bool {
    is_installing() || PENDING.is_staged() || OLDER_VERSION_READY.load(Ordering::SeqCst)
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

fn current_install_target(build: &BuildInfo) -> Option<PathBuf> {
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

fn api_client() -> Result<reqwest::Client, CommandError> {
    Ok(metadata::http::build_client(API_TIMEOUT).map_err(metadata::MetadataError::from)?)
}

async fn check_context(build: &BuildInfo) -> CheckContext<'_> {
    CheckContext {
        api_base: GITHUB_API_BASE,
        channel: &build.channel,
        version: &build.version,
        commit: &build.commit,
        install_kind: build.install_kind,
        prefer_bazzite: crate::platform::updater::prefer_bazzite().await,
        now: unix_now(),
    }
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

    let info = check::check_release(&api_client()?, &check_context(&build).await).await?;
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

/// This build and the path its updates are written to. Fails for installations that cannot update
/// themselves.
async fn self_updating_build() -> Result<(BuildInfo, PathBuf), CommandError> {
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
    Ok((build, target))
}

async fn expected_sha256(asset: &UpdateAsset) -> Result<String, CommandError> {
    let client =
        metadata::http::build_client(CHECKSUMS_TIMEOUT).map_err(metadata::MetadataError::from)?;
    check::resolve_sha256(&client, asset).await
}

async fn install_asset(
    app: &AppHandle,
    build: &BuildInfo,
    asset: &UpdateAsset,
    sha256: &str,
    target: &Path,
) -> Result<(), CommandError> {
    install::download_and_replace(app, build.install_kind, asset, sha256, target).await?;
    PENDING.staged(build.install_kind);
    Ok(())
}

/// Downloads, verifies (SHA-256) and replaces/stages the update for self-updating installations.
#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let (build, target) = self_updating_build().await?;
    let _guard = InstallGuard::acquire()?;

    // Forced check: confirm the latest release and asset metadata right before downloading.
    let info = perform_check(&state.db, true).await?;
    let asset = info
        .asset
        .as_ref()
        .filter(|_| info.available)
        .ok_or_else(|| CommandError::validation("No update available to install"))?;
    let sha256 = expected_sha256(asset).await?;
    install_asset(&app, &build, asset, &sha256, &target).await
}

async fn previous_release(build: &BuildInfo) -> Result<Option<PreviousRelease>, CommandError> {
    let ctx = check_context(build).await;
    check::find_previous(&api_client()?, &ctx, OLDEST_COMPATIBLE_RELEASE).await
}

/// The release before this one, if this installation can go back to it.
#[tauri::command]
pub async fn find_previous_version() -> Result<Option<PreviousRelease>, CommandError> {
    let (build, _) = self_updating_build().await?;
    previous_release(&build).await
}

/// Installs the release before this one, like an update. `version` is the one the user agreed to.
/// Keeps a safety copy of the library first and changes nothing without one.
#[tauri::command]
pub async fn install_previous_version(
    version: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: install_previous_version({version:?})");
    let (build, target) = self_updating_build().await?;
    ensure_can_restart(is_update_waiting())?;
    let _guard = InstallGuard::acquire()?;
    let previous = previous_release(&build)
        .await?
        .filter(|previous| previous.version == version)
        .ok_or_else(|| CommandError::not_found("This version is no longer available"))?;
    let sha256 = expected_sha256(&previous.asset).await?;
    {
        let _library = state.jobs.library.begin().await?;
        make_copy_before_downgrade(&state.db, &app.path().app_data_dir()?).await?;
    }
    install_asset(&app, &build, &previous.asset, &sha256, &target).await?;
    OLDER_VERSION_READY.store(true, Ordering::SeqCst);
    prepare_older_version(&state.db, &build.version).await;
    Ok(())
}

/// Leaves notes for the older version that runs next. It works without them, so a failure does not
/// undo the installation.
async fn prepare_older_version(db: &Database, left: &str) {
    if let Err(e) = db.mark_for_older_release().await {
        warn!("The older version will not go back to its own safety copies: {e}");
    }
    if let Err(e) = skip_left_version(db, left).await {
        warn!("The older version will announce {left}: {e}");
    }
}

async fn skip_left_version(db: &Database, version: &str) -> Result<(), CommandError> {
    let skipped = db.get_app_setting(SETTING_SKIPPED).await?;
    if updater::skips_left_version(version, skipped.as_deref()) {
        db.set_app_setting(SETTING_SKIPPED, version).await?;
    }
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
        let target = crate::platform::updater::restart_target(
            build.install_kind,
            home.as_deref(),
            appimage.as_deref(),
        )
        .ok_or_else(|| {
            CommandError::validation("No staged update or launcher was found to restart")
        })?;
        crate::platform::updater::spawn_detached_restart(build.install_kind, &target)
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
    let Some(target) = crate::platform::updater::restart_target(kind, None, None) else {
        warn!("The downloaded update is gone; nothing to apply on quit");
        return;
    };
    if let Err(e) = crate::platform::updater::apply_on_quit(kind, &target) {
        warn!("Failed to apply the update on quit: {}", e);
    }
}
