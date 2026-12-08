//! Host playback bridge for desktop integration inputs (MPRIS and FIFO/socket IPC).
//!
//! Routing external controls through [`PlaybackHostBridge`] ensures MPRIS and the Unix socket/FIFO
//! perform the same host-side work as the Tauri UI and tray (queue cursor persistence, radio state
//! management, Discord RPC sync, session saving, and clean shutdown on `Quit`).

use audio_engine::AudioEngine;
use domain::queue::{LoopMode, QueueItem};
use domain::PlaybackState;
use std::sync::Arc;
use std::time::Duration;

/// Host control sink invoked by `MprisController` and `ControlIpcServer`.
pub trait PlaybackHostBridge: Send + Sync {
    fn play(&self) -> Result<(), String>;
    fn pause(&self) -> Result<(), String>;
    fn play_pause(&self) -> Result<PlaybackState, String>;
    fn stop(&self) -> Result<(), String>;
    fn next(&self) -> Result<Option<QueueItem>, String>;
    fn previous(&self) -> Result<Option<QueueItem>, String>;
    fn seek_to(&self, position_ms: u64) -> Result<(), String>;
    fn seek_by(&self, offset_ms: i64) -> Result<(), String>;
    fn set_loop_mode(&self, mode: LoopMode);
    fn set_shuffle(&self, enabled: bool);
    fn set_volume(&self, volume: f64) -> Result<(), String>;
    fn set_rate_ratio(&self, rate: f64) -> Result<(), String>;
    fn open_uri(&self, uri: &str) -> Result<(), String>;
    fn quit(&self);
}

/// Default [`PlaybackHostBridge`] forwarding directly to [`AudioEngine`] when no host coordinator is attached.
pub struct EngineHostBridge {
    engine: Arc<AudioEngine>,
}

impl EngineHostBridge {
    pub fn new(engine: Arc<AudioEngine>) -> Self {
        Self { engine }
    }
}

impl PlaybackHostBridge for EngineHostBridge {
    fn play(&self) -> Result<(), String> {
        self.engine.play().map_err(|e| e.to_string())
    }

    fn pause(&self) -> Result<(), String> {
        self.engine.pause().map_err(|e| e.to_string())
    }

    fn play_pause(&self) -> Result<PlaybackState, String> {
        if self.engine.state() == PlaybackState::Playing {
            self.engine.pause().map_err(|e| e.to_string())?;
            Ok(PlaybackState::Paused)
        } else {
            self.engine.play().map_err(|e| e.to_string())?;
            Ok(PlaybackState::Playing)
        }
    }

    fn stop(&self) -> Result<(), String> {
        self.engine.stop().map_err(|e| e.to_string())
    }

    fn next(&self) -> Result<Option<QueueItem>, String> {
        self.engine.play_next().map_err(|e| e.to_string())
    }

    fn previous(&self) -> Result<Option<QueueItem>, String> {
        self.engine.play_previous().map_err(|e| e.to_string())
    }

    fn seek_to(&self, position_ms: u64) -> Result<(), String> {
        self.engine
            .seek(Duration::from_millis(position_ms))
            .map_err(|e| e.to_string())
    }

    fn seek_by(&self, offset_ms: i64) -> Result<(), String> {
        let cur = self
            .engine
            .position()
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let dur = self
            .engine
            .duration()
            .map(|d| d.as_millis() as i64)
            .unwrap_or(i64::MAX);
        let target = cur.saturating_add(offset_ms).clamp(0, dur.max(0)) as u64;
        self.seek_to(target)
    }

    fn set_loop_mode(&self, mode: LoopMode) {
        self.engine.set_loop_mode(mode);
    }

    fn set_shuffle(&self, enabled: bool) {
        self.engine.set_shuffle(enabled);
    }

    fn set_volume(&self, volume: f64) -> Result<(), String> {
        self.engine.set_volume(volume).map_err(|e| e.to_string())
    }

    fn set_rate_ratio(&self, rate: f64) -> Result<(), String> {
        self.engine.set_rate_ratio(rate).map_err(|e| e.to_string())
    }

    fn open_uri(&self, uri: &str) -> Result<(), String> {
        self.engine
            .load_uri(uri)
            .and_then(|_| self.engine.play())
            .map_err(|e| e.to_string())
    }

    fn quit(&self) {
        let _ = self.engine.stop();
    }
}
