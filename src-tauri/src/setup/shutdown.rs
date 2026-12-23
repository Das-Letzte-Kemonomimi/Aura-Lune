//! Clean-up when the app quits (`RunEvent::Exit`).

use crate::AppState;
use crate::setup::restore::VOLUME_SETTING_KEY;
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
    crate::setup::playback_ticker::stop_playback_ticker();
    // The receiver holds the state, which holds the engine.
    state.engine.set_visual_frame_sink(None);
    crate::setup::playback_ticker::flush_listening_on_exit(&state);
    // Debounced writers must not fire after the final saves below (they would store the stopped
    // engine, position 0).
    state.rt.block_on(async {
        state.session_saver.close().await;
        state.queue_saver.close().await;
    });
    if let Err(e) = state.rt.block_on(state.sound_profiles.close()) {
        warn!("Failed to save the sound profile on quit: {}", e);
    }
    crate::setup::session::save_session_sync(&state.db, &state.rt, &state.engine, &state.radio);
    let queue = state.engine.queue();
    if let Err(e) = state.rt.block_on(state.db.save_queue_state(&queue)) {
        warn!("Failed to save the queue on quit: {}", e);
    }
    let volume = state.engine.volume().clamp(0.0, 1.0);
    if let Err(e) = state.rt.block_on(
        state
            .db
            .set_app_setting(VOLUME_SETTING_KEY, &volume.to_string()),
    ) {
        warn!("Failed to save the volume on quit: {}", e);
    }
    crate::setup::window_layout::save_sync(app, &state);
    let _ = state.engine.stop();
    if let Some(ipc) = &state.integrations.control_ipc {
        ipc.stop();
    }
    if let Err(e) = state.rt.block_on(state.db.optimize()) {
        warn!("Failed to optimize SQLite database on exit: {}", e);
    }
    desktop_integration::cleanup_waybar_status();
    // Last: the helper waits for this process to end.
    crate::commands::updates::apply_pending_on_quit();
    crate::logging::flush_and_shutdown();
}
