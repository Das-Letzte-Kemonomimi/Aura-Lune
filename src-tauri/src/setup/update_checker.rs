//! Background update check: first a few seconds after every start-up and always after an app update
//! (skipped only if this build was checked within the last 5 min, so quick re-opens query GitHub once),
//! then whenever 6 h have passed since the last successful check (also across restarts and suspend).
//! A failed check, including the start-up one, is retried after 15 min. Turned off with the
//! `update_check_enabled = false` setting. Every result is sent to the UI (`auralune://update-checked`):
//! nothing is downloaded without the user's decision.

use crate::AppState;
use crate::commands::updates::{cached_info, perform_check, unix_now};
use crate::updater::{
    self, InstallKind, SETTING_ENABLED, SETTING_LAST_CHECKED, UPDATE_CHECKED_EVENT,
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tracing::{debug, info, warn};

/// Starts the loop in the app's tokio runtime. Called once, after `app.manage(AppState)`.
pub fn spawn_update_checker(app: AppHandle) {
    let Some(state) = app.try_state::<AppState>().map(|s| s.inner().clone()) else {
        warn!("Update check: no AppState, the loop did not start");
        return;
    };
    // A debug build (dev server) does not query GitHub on its own, and Flatpak updates itself.
    let kind = updater::current_build_info().install_kind;
    if kind == InstallKind::DevServer || !updater::checks_for_updates(kind) {
        debug!("Background update check skipped ({kind:?})");
        return;
    }
    let rt = state.rt.clone();
    rt.spawn(async move {
        tokio::time::sleep(Duration::from_secs(updater::STARTUP_DELAY_SECS)).await;
        let mut retry_not_before: Option<u64> = None;
        // Stays set until the start-up check succeeds or turns out to be unnecessary.
        let mut launch_pending = true;
        loop {
            let now = unix_now();
            let last_checked = state
                .db
                .get_app_setting(SETTING_LAST_CHECKED)
                .await
                .ok()
                .flatten()
                .and_then(|v| v.parse::<u64>().ok());
            if launch_pending {
                let build = tokio::task::spawn_blocking(updater::current_build_info).await;
                let has_current_result = match &build {
                    Ok(build) => cached_info(&state.db, build).await.is_some(),
                    Err(_) => false,
                };
                launch_pending = updater::startup_check_due(now, last_checked, has_current_result);
            }
            // The start-up check ignores the 6 h throttle; later passes follow the 6 h cadence
            // measured from the last successful check.
            let due = if launch_pending {
                !updater::retry_paused(now, retry_not_before)
            } else {
                updater::background_check_due(now, last_checked, retry_not_before)
            };
            if due && is_enabled(&state).await {
                // The throttle is decided here, so `perform_check` always queries GitHub.
                match perform_check(&state.db, true).await {
                    Ok(update) => {
                        retry_not_before = None;
                        launch_pending = false;
                        if update.available {
                            info!("Update available: {:?}", update.latest_version);
                        } else {
                            info!("Update check: the app is up to date");
                        }
                        // Also when up to date, so the UI shows the time of this check.
                        if let Err(e) = app.emit(UPDATE_CHECKED_EVENT, &update) {
                            warn!("Update check: failed to notify the UI: {}", e);
                        }
                    }
                    Err(e) => {
                        warn!("Update check failed, retrying later: {}", e);
                        retry_not_before = Some(now + updater::RETRY_AFTER_FAILURE_SECS);
                    }
                }
            }
            tokio::time::sleep(Duration::from_secs(updater::POLL_INTERVAL_SECS)).await;
        }
    });
}

/// The user switch for background checks (on unless explicitly `false`).
async fn is_enabled(state: &AppState) -> bool {
    state
        .db
        .get_app_setting(SETTING_ENABLED)
        .await
        .ok()
        .flatten()
        .map(|v| v != "false")
        .unwrap_or(true)
}
