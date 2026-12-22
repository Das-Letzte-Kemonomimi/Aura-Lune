//! Background updates for app-managed tools: about once a day, compare the published checksum of
//! each managed tool with the one recorded at install time and install newer releases.
//! System installs are never touched, and nothing runs when the user turned auto-update off.

use super::install::{fetch_latest_sha256, install_tool, progress_emitter, read_manifest};
use super::{now_ms, set_update_available, ToolId};
use crate::commands::error::CommandError;
use crate::AppState;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// `"true"` / `"false"`; missing means on.
pub const TOOLS_AUTO_UPDATE_KEY: &str = "tools_auto_update";
/// Epoch milliseconds of the last completed update check.
pub const TOOLS_LAST_CHECK_KEY: &str = "tools_last_update_check_ms";
/// Emitted with the new `ExternalToolsStatus` after a background update installed something.
pub const TOOLS_UPDATED_EVENT: &str = "auralune://tools-updated";

const CHECK_INTERVAL_MS: u64 = 24 * 60 * 60 * 1000;
const STARTUP_DELAY: Duration = Duration::from_secs(90);
const LOOP_INTERVAL: Duration = Duration::from_secs(60 * 60);

pub async fn auto_update_enabled(state: &AppState) -> bool {
    !matches!(
        state.db.get_app_setting(TOOLS_AUTO_UPDATE_KEY).await,
        Ok(Some(value)) if value.trim().eq_ignore_ascii_case("false")
    )
}

pub async fn last_check_ms(state: &AppState) -> Option<u64> {
    state
        .db
        .get_app_setting(TOOLS_LAST_CHECK_KEY)
        .await
        .ok()
        .flatten()
        .and_then(|v| v.trim().parse::<u64>().ok())
}

pub async fn record_check(state: &AppState) {
    let _ = state
        .db
        .set_app_setting(TOOLS_LAST_CHECK_KEY, &now_ms().to_string())
        .await;
}

/// Whether a scheduled check is due, given the last check time.
pub fn check_is_due(last_check_ms: Option<u64>, now_ms: u64) -> bool {
    last_check_ms.is_none_or(|last| now_ms.saturating_sub(last) >= CHECK_INTERVAL_MS)
}

/// Whether the managed copy differs from the latest release. A copy without a manifest entry
/// (installed by an older version of the app) always counts as outdated.
pub fn is_update_available(installed_sha256: Option<&str>, latest_sha256: &str) -> bool {
    installed_sha256.is_none_or(|sha| !sha.eq_ignore_ascii_case(latest_sha256))
}

/// Checks every managed tool against its latest release and records the result.
/// Returns the tools that have an update.
pub async fn check_managed_updates(data_dir: &Path) -> Result<Vec<ToolId>, CommandError> {
    let dir = data_dir.to_path_buf();
    let manifest = tokio::task::spawn_blocking(move || read_manifest(&dir))
        .await
        .map_err(|e| CommandError::internal(format!("Manifest task failed: {e}")))?;
    let mut outdated = Vec::new();
    let mut last_error = None;
    for tool in ToolId::ALL {
        let managed = crate::setup::managed_tools_dir_in(data_dir).join(tool.executable_name());
        if !crate::setup::is_executable_file(&managed) {
            set_update_available(tool, false);
            continue;
        }
        match fetch_latest_sha256(tool).await {
            Ok(latest) => {
                let installed = manifest
                    .get(tool.binary_name())
                    .map(|e| e.asset_sha256.as_str());
                let available = is_update_available(installed, &latest);
                set_update_available(tool, available);
                if available {
                    outdated.push(tool);
                }
            }
            Err(err) => {
                tracing::warn!(tool = tool.label(), "Tool update check failed: {err}");
                last_error = Some(err);
            }
        }
    }
    match last_error {
        Some(err) if outdated.is_empty() => Err(err),
        _ => Ok(outdated),
    }
}

async fn run_scheduled_check(state: &AppState, app: &AppHandle, data_dir: &Path) {
    if !auto_update_enabled(state).await || !check_is_due(last_check_ms(state).await, now_ms()) {
        return;
    }
    let outdated = match check_managed_updates(data_dir).await {
        Ok(list) => list,
        Err(err) => {
            tracing::info!("Skipping tool auto-update: {err}");
            return;
        }
    };
    record_check(state).await;
    let mut installed_any = false;
    for tool in outdated {
        match install_tool(data_dir, tool, Some(progress_emitter(app.clone(), tool))).await {
            Ok(()) => {
                set_update_available(tool, false);
                installed_any = true;
            }
            Err(err) => tracing::warn!(tool = tool.label(), "Tool auto-update failed: {err}"),
        }
    }
    if !installed_any {
        return;
    }
    if let Ok(status) = super::status_after_change(state, data_dir).await {
        let _ = app.emit(TOOLS_UPDATED_EVENT, status);
    }
}

/// Starts the hourly loop that runs a due update check (after a short startup delay).
pub fn spawn_tools_auto_update(state: AppState, app: AppHandle, data_dir: PathBuf) {
    let rt = state.rt.clone();
    rt.spawn(async move {
        tokio::time::sleep(STARTUP_DELAY).await;
        loop {
            run_scheduled_check(&state, &app, &data_dir).await;
            tokio::time::sleep(LOOP_INTERVAL).await;
        }
    });
}
