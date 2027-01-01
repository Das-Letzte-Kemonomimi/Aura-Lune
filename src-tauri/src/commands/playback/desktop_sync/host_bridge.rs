//! Media key and system control actions, forwarded to the player.

use crate::AppState;
use crate::commands::error::CommandError;
use crate::commands::playback::{
    load_internal, pause_internal, play_internal, play_pause_internal, seek_internal,
    set_volume_internal, stop_internal,
};
use crate::commands::queue::{persist_queue_cursor, play_next_internal, play_previous_internal};
use desktop_integration::{EngineHostBridge, HostBridgeError, PlaybackHostBridge};
use domain::PlaybackState;
use domain::queue::{LoopMode, QueueItem};
use std::sync::{Arc, OnceLock};

/// Host playback coordinator wiring MPRIS & FIFO/Unix-socket controls to `src-tauri`'s handlers
/// so desktop controls persist queue cursors, session state, radio polling, and Discord RPC identically to the UI.
pub struct HostPlaybackBridge {
    fallback: EngineHostBridge,
    slot: OnceLock<(AppState, tauri::AppHandle)>,
}

impl HostPlaybackBridge {
    pub fn new(engine: Arc<audio_engine::AudioEngine>) -> Self {
        Self {
            fallback: EngineHostBridge::new(engine),
            slot: OnceLock::new(),
        }
    }

    /// Attaches the initialized `AppState` and `AppHandle` once startup completes.
    pub fn attach(&self, state: AppState, app_handle: tauri::AppHandle) {
        let _ = self.slot.set((state, app_handle));
    }

    /// Runs the app's own action, or the engine's `fallback` while the app still starts.
    fn run<T, E: Into<CommandError>>(
        &self,
        action: impl FnOnce(&AppState) -> Result<T, E>,
        fallback: impl FnOnce(&EngineHostBridge) -> Result<T, HostBridgeError>,
    ) -> Result<T, HostBridgeError> {
        match self.slot.get() {
            Some((state, _)) => action(state).map_err(|e| HostBridgeError::host(e.into())),
            None => fallback(&self.fallback),
        }
    }
}

impl PlaybackHostBridge for HostPlaybackBridge {
    fn play(&self) -> Result<(), HostBridgeError> {
        self.run(play_internal, EngineHostBridge::play)
    }

    fn pause(&self) -> Result<(), HostBridgeError> {
        self.run(pause_internal, EngineHostBridge::pause)
    }

    fn play_pause(&self) -> Result<PlaybackState, HostBridgeError> {
        self.run(play_pause_internal, EngineHostBridge::play_pause)
    }

    fn stop(&self) -> Result<(), HostBridgeError> {
        self.run(stop_internal, EngineHostBridge::stop)
    }

    fn next(&self) -> Result<Option<QueueItem>, HostBridgeError> {
        self.run(play_next_internal, EngineHostBridge::next)
    }

    fn previous(&self) -> Result<Option<QueueItem>, HostBridgeError> {
        self.run(play_previous_internal, EngineHostBridge::previous)
    }

    fn seek_to(&self, position_ms: u64) -> Result<(), HostBridgeError> {
        self.run(
            |state| seek_internal(state, position_ms, true),
            |engine| engine.seek_to(position_ms),
        )
    }

    fn seek_by(&self, offset_ms: i64) -> Result<(), HostBridgeError> {
        self.run(
            |state| {
                let now = state.engine.position().map_or(0, |d| d.as_millis() as i64);
                let end = state.engine.duration();
                let end = end.map_or(i64::MAX, |d| d.as_millis() as i64);
                let target = now.saturating_add(offset_ms).clamp(0, end);
                seek_internal(state, target as u64, true)
            },
            |engine| engine.seek_by(offset_ms),
        )
    }

    fn set_loop_mode(&self, mode: LoopMode) {
        let Some((state, _)) = self.slot.get() else {
            self.fallback.set_loop_mode(mode);
            return;
        };
        state.engine.set_loop_mode(mode);
        persist_queue_cursor(state);
    }

    fn set_shuffle(&self, enabled: bool) {
        let Some((state, _)) = self.slot.get() else {
            self.fallback.set_shuffle(enabled);
            return;
        };
        state.engine.set_shuffle(enabled);
        persist_queue_cursor(state);
    }

    fn set_volume(&self, volume: f64) -> Result<(), HostBridgeError> {
        self.run(
            |state| set_volume_internal(state, volume, None),
            |engine| engine.set_volume(volume),
        )
    }

    fn set_rate_ratio(&self, rate: f64) -> Result<(), HostBridgeError> {
        self.run(
            |state| state.engine.set_rate_ratio(rate),
            |engine| engine.set_rate_ratio(rate),
        )
    }

    /// Loads and plays `uri`. Blocks on async work, so call it from a blocking thread only, as
    /// the media controls do: on an async worker `block_on` panics.
    fn open_uri(&self, uri: &str) -> Result<(), HostBridgeError> {
        self.run(
            |state| {
                // Otherwise another file was opened since, and whoever opened that one plays it.
                if state.rt.block_on(load_internal(state, uri))? {
                    play_internal(state)?;
                }
                Ok::<_, CommandError>(())
            },
            |engine| engine.open_uri(uri),
        )
    }

    fn raise(&self) {
        let Some((_, app_handle)) = self.slot.get() else {
            return;
        };
        let app = app_handle.clone();
        let shown =
            app_handle.run_on_main_thread(move || crate::setup::tray::show_main_window(&app));
        if let Err(e) = shown {
            tracing::warn!("Could not show the window: {e}");
        }
    }

    fn quit(&self) {
        match self.slot.get() {
            Some((_, app_handle)) => app_handle.exit(0),
            None => self.fallback.quit(),
        }
    }
}
