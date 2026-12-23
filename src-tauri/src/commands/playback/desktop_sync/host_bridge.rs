//! Media key and system control actions, forwarded to the player.

use super::*;

/// Host playback coordinator wiring MPRIS & FIFO/Unix-socket controls to `src-tauri`'s handlers
/// so desktop controls persist queue cursors, session state, radio polling, and Discord RPC identically to the UI.
pub struct HostPlaybackBridge {
    fallback: desktop_integration::EngineHostBridge,
    slot: std::sync::OnceLock<(AppState, tauri::AppHandle)>,
}

impl HostPlaybackBridge {
    pub fn new(engine: std::sync::Arc<audio_engine::AudioEngine>) -> Self {
        Self {
            fallback: desktop_integration::EngineHostBridge::new(engine),
            slot: std::sync::OnceLock::new(),
        }
    }

    /// Attaches the initialized `AppState` and `AppHandle` once startup completes.
    pub fn attach(&self, state: AppState, app_handle: tauri::AppHandle) {
        let _ = self.slot.set((state, app_handle));
    }
}

impl desktop_integration::PlaybackHostBridge for HostPlaybackBridge {
    fn play(&self) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.play();
        };
        super::super::play_internal(state).map_err(HostBridgeError::host)
    }

    fn pause(&self) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.pause();
        };
        super::super::pause_internal(state).map_err(HostBridgeError::host)
    }

    fn play_pause(&self) -> Result<PlaybackState, HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.play_pause();
        };
        if state.engine.state() == PlaybackState::Playing {
            super::super::pause_internal(state).map_err(HostBridgeError::host)?;
            Ok(PlaybackState::Paused)
        } else {
            super::super::play_internal(state).map_err(HostBridgeError::host)?;
            Ok(PlaybackState::Playing)
        }
    }

    fn stop(&self) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.stop();
        };
        super::super::stop_internal(state).map_err(HostBridgeError::host)
    }

    fn next(&self) -> Result<Option<QueueItem>, HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.next();
        };
        crate::commands::queue::play_next_internal(state).map_err(HostBridgeError::host)
    }

    fn previous(&self) -> Result<Option<QueueItem>, HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.previous();
        };
        crate::commands::queue::play_previous_internal(state).map_err(HostBridgeError::host)
    }

    fn seek_to(&self, position_ms: u64) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.seek_to(position_ms);
        };
        super::super::seek_internal(state, position_ms, Some(true)).map_err(HostBridgeError::host)
    }

    fn seek_by(&self, offset_ms: i64) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.seek_by(offset_ms);
        };
        let cur = state
            .engine
            .position()
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let dur = state
            .engine
            .duration()
            .map(|d| d.as_millis() as i64)
            .unwrap_or(i64::MAX);
        let target = cur.saturating_add(offset_ms).clamp(0, dur.max(0)) as u64;
        super::super::seek_internal(state, target, Some(true)).map_err(HostBridgeError::host)
    }

    fn set_loop_mode(&self, mode: domain::queue::LoopMode) {
        let Some((state, _)) = self.slot.get() else {
            self.fallback.set_loop_mode(mode);
            return;
        };
        state.engine.set_loop_mode(mode);
        crate::commands::queue::persist_queue_cursor(state);
    }

    fn set_shuffle(&self, enabled: bool) {
        let Some((state, _)) = self.slot.get() else {
            self.fallback.set_shuffle(enabled);
            return;
        };
        state.engine.set_shuffle(enabled);
        crate::commands::queue::persist_queue_cursor(state);
    }

    fn set_volume(&self, volume: f64) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.set_volume(volume);
        };
        state
            .engine
            .set_volume(volume)
            .map_err(HostBridgeError::from)?;
        state.integrations.mpris_volume.schedule_update(
            &state.integrations.media_controls,
            &state.rt,
            volume,
        );
        state.session_saver.request_periodic_save();
        Ok(())
    }

    fn set_rate_ratio(&self, rate: f64) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.set_rate_ratio(rate);
        };
        state
            .engine
            .set_rate_ratio(rate)
            .map_err(HostBridgeError::from)
    }

    fn open_uri(&self, uri: &str) -> Result<(), HostBridgeError> {
        let Some((state, _)) = self.slot.get() else {
            return self.fallback.open_uri(uri);
        };
        state.engine.load_uri(uri).map_err(HostBridgeError::from)?;
        super::super::clear_radio_state(state);
        let queue_item = state
            .rt
            .block_on(super::super::resolve_queue_item(uri, state));
        state.engine.set_active_item(queue_item.clone());
        state
            .engine
            .play_with_fade(true)
            .map_err(HostBridgeError::from)?;
        crate::commands::queue::after_track_switch(state, Some(&queue_item), true);
        Ok(())
    }

    fn quit(&self) {
        let Some((_, app_handle)) = self.slot.get() else {
            self.fallback.quit();
            return;
        };
        app_handle.exit(0);
    }
}
