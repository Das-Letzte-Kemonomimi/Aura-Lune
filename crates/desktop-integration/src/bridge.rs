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
        Ok(self.engine.play()?)
    }

    fn pause(&self) -> Result<(), HostBridgeError> {
        Ok(self.engine.pause()?)
    }

    fn play_pause(&self) -> Result<PlaybackState, HostBridgeError> {
        if self.engine.is_playing_or_starting() {
            self.engine.pause()?;
            Ok(PlaybackState::Paused)
        } else {
            self.engine.play()?;
            Ok(PlaybackState::Playing)
        }
    }

    fn stop(&self) -> Result<(), HostBridgeError> {
        Ok(self.engine.stop()?)
    }

    fn next(&self) -> Result<Option<QueueItem>, HostBridgeError> {
        Ok(self.engine.play_next()?)
    }

    fn previous(&self) -> Result<Option<QueueItem>, HostBridgeError> {
        Ok(self.engine.play_previous()?)
    }

    fn seek_to(&self, position_ms: u64) -> Result<(), HostBridgeError> {
        Ok(self.engine.seek(Duration::from_millis(position_ms))?)
    }

    fn seek_by(&self, offset_ms: i64) -> Result<(), HostBridgeError> {
        let as_ms = |time: Duration| time.as_millis() as i64;
        let position = self.engine.position().map_or(0, as_ms);
        let end = self.engine.duration().map_or(i64::MAX, as_ms);
        self.seek_to(position.saturating_add(offset_ms).clamp(0, end) as u64)
    }

    fn set_loop_mode(&self, mode: LoopMode) {
        self.engine.set_loop_mode(mode);
    }

    fn set_shuffle(&self, enabled: bool) {
        self.engine.set_shuffle(enabled);
    }

    fn set_volume(&self, volume: f64) -> Result<(), HostBridgeError> {
        Ok(self.engine.set_volume(volume)?)
    }

    fn set_rate_ratio(&self, rate: f64) -> Result<(), HostBridgeError> {
        Ok(self.engine.set_rate_ratio(rate)?)
    }

    fn open_uri(&self, uri: &str) -> Result<(), HostBridgeError> {
        self.engine.load_uri(uri)?;
        self.play()
    }

    fn quit(&self) {
        let _ = self.engine.stop();
    }
}
