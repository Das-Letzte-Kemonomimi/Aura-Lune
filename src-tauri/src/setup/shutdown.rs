//! Clean-up when the app quits (`RunEvent::Exit`).

use crate::AppState;
use crate::setup::playback_ticker::{flush_listening_on_exit, stop_playback_ticker};
use crate::setup::restore::VOLUME_SETTING_KEY;
use crate::setup::session::save_session;
use std::fmt::Display;
use tauri::{AppHandle, Manager};
use tracing::{info, warn};

/// Stops playback, saves the final queue state synchronously (a delayed write
/// might not make it in time), removes the Waybar status file, stops the IPC control server and
/// starts a downloaded Windows update.
pub fn on_exit(app: &AppHandle) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    info!("Quitting Auralune: saving state and releasing resources");
    stop_playback_ticker();
    // The receiver holds the state, which holds the engine.
    state.engine.set_visual_frame_sink(None);
    flush_listening_on_exit(&state);
    state.rt.block_on(save_all(&state));
    crate::setup::window_layout::save_sync(app, &state);
    let _ = state.engine.stop();
    if let Some(ipc) = &state.integrations.control_ipc {
        ipc.stop();
    }
    log_failure(
        "optimize the library",
        state.rt.block_on(state.db.optimize()),
    );
    desktop_integration::cleanup_waybar_status();
    // Last: the helper waits for this process to end.
    crate::commands::updates::apply_pending_on_quit();
    crate::logging::flush_and_shutdown();
}

async fn save_all(state: &AppState) {
    // Debounced writers must not fire after the final saves below (they would store the stopped
    // engine, position 0).
    state.session_saver.close().await;
    state.queue_saver.close().await;
    log_failure("save the sound profile", state.sound_profiles.close().await);
    save_session(&state.db, &state.engine, &state.radio).await;
    log_failure(
        "save the queue",
        state.db.save_queue_state(&state.engine.queue()).await,
    );
    let volume = state.engine.volume().clamp(0.0, 1.0).to_string();
    log_failure(
        "save the volume",
        state.db.set_app_setting(VOLUME_SETTING_KEY, &volume).await,
    );
}

fn log_failure(action: &str, result: Result<(), impl Display>) {
    if let Err(e) = result {
        warn!("Failed to {action} on quit: {e}");
    }
}
