//! Host playback bridge for desktop integration inputs (MPRIS and FIFO/socket IPC).
//!
//! Routing external controls through [`PlaybackHostBridge`] ensures MPRIS and the Unix socket/FIFO
//! perform the same host-side work as the Tauri UI and tray (queue cursor persistence, radio state
//! management, Discord RPC sync, session saving, and clean shutdown on `Quit`).

use audio_engine::{AudioEngine, AudioEngineError};
use domain::PlaybackState;
use domain::queue::{LoopMode, QueueItem};
use std::sync::Arc;
use std::time::Duration;

/// Why a host control (MPRIS, FIFO or socket command) failed.
#[derive(Debug, thiserror::Error)]
pub enum HostBridgeError {
    /// The audio engine refused the request (missing file, pipeline failure, …).
    #[error(transparent)]
    Engine(#[from] AudioEngineError),
    /// The host's own handler failed (queue, session or radio work around the engine call).
    #[error(transparent)]
    Host(Box<dyn std::error::Error + Send + Sync>),
}

impl HostBridgeError {
    /// Wraps a failure of the host's handlers, keeping the original error as the source.
    pub fn host(error: impl std::error::Error + Send + Sync + 'static) -> Self {
        Self::Host(Box::new(error))
    }
}

/// Host control sink invoked by `MprisController` and `ControlIpcServer`.
pub trait PlaybackHostBridge: Send + Sync {
    fn play(&self) -> Result<(), HostBridgeError>;
    fn pause(&self) -> Result<(), HostBridgeError>;
    fn play_pause(&self) -> Result<PlaybackState, HostBridgeError>;
    fn stop(&self) -> Result<(), HostBridgeError>;
    fn next(&self) -> Result<Option<QueueItem>, HostBridgeError>;
    fn previous(&self) -> Result<Option<QueueItem>, HostBridgeError>;
    fn seek_to(&self, position_ms: u64) -> Result<(), HostBridgeError>;
    fn seek_by(&self, offset_ms: i64) -> Result<(), HostBridgeError>;
    fn set_loop_mode(&self, mode: LoopMode);
    fn set_shuffle(&self, enabled: bool);
    fn set_volume(&self, volume: f64) -> Result<(), HostBridgeError>;
    fn set_rate_ratio(&self, rate: f64) -> Result<(), HostBridgeError>;
    fn open_uri(&self, uri: &str) -> Result<(), HostBridgeError>;
    /// Brings the player's window to the front. Without a host there is none.
    fn raise(&self) {}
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
    fn play(&self) -> Result<(), HostBridgeError> {
        self.engine.play().map_err(HostBridgeError::from)
    }

    fn pause(&self) -> Result<(), HostBridgeError> {
        self.engine.pause().map_err(HostBridgeError::from)
    }

    fn play_pause(&self) -> Result<PlaybackState, HostBridgeError> {
        if self.engine.is_playing_or_starting() {
            self.engine.pause().map_err(HostBridgeError::from)?;
            Ok(PlaybackState::Paused)
        } else {
            self.engine.play().map_err(HostBridgeError::from)?;
            Ok(PlaybackState::Playing)
        }
    }

    fn stop(&self) -> Result<(), HostBridgeError> {
        self.engine.stop().map_err(HostBridgeError::from)
    }

    fn next(&self) -> Result<Option<QueueItem>, HostBridgeError> {
        self.engine.play_next().map_err(HostBridgeError::from)
    }

    fn previous(&self) -> Result<Option<QueueItem>, HostBridgeError> {
        self.engine.play_previous().map_err(HostBridgeError::from)
    }

    fn seek_to(&self, position_ms: u64) -> Result<(), HostBridgeError> {
        self.engine
            .seek(Duration::from_millis(position_ms))
            .map_err(HostBridgeError::from)
    }

    fn seek_by(&self, offset_ms: i64) -> Result<(), HostBridgeError> {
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

    fn set_volume(&self, volume: f64) -> Result<(), HostBridgeError> {
        self.engine
            .set_volume(volume)
            .map_err(HostBridgeError::from)
    }

    fn set_rate_ratio(&self, rate: f64) -> Result<(), HostBridgeError> {
        self.engine
            .set_rate_ratio(rate)
            .map_err(HostBridgeError::from)
    }

    fn open_uri(&self, uri: &str) -> Result<(), HostBridgeError> {
        self.engine
            .load_uri(uri)
            .and_then(|_| self.engine.play())
            .map_err(HostBridgeError::from)
    }

    fn quit(&self) {
        let _ = self.engine.stop();
    }
}
