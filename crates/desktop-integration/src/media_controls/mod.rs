//! Cross-platform OS media controls trait (MPRIS on Linux, SMTC on Windows, no-op fallback).

use crate::bridge::PlaybackHostBridge;
use audio_engine::AudioEngine;
use domain::PlaybackState;
use std::sync::Arc;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub use linux::{AuraluneMprisHandler, MprisController, MprisMediaControls};

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
pub use windows::SmtcMediaControls;

mod late;
pub use late::LateMediaControls;

mod noop;
pub use noop::NoopMediaControls;

/// Track metadata published to the OS media control surface.
#[derive(Debug, Clone, Default)]
pub struct MediaTrackInfo {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: u64,
    pub art_url: Option<String>,
}

impl MediaTrackInfo {
    /// Whether `other` describes the same song. A cover or length found later does not change it.
    fn is_same_song(&self, other: &Self) -> bool {
        self.title == other.title && self.artist == other.artist && self.album == other.album
    }
}

/// Compatibility alias for existing callers.
pub type MprisTrackInfo = MediaTrackInfo;

/// Non-blocking, stateful OS media controls interface.
///
/// Implementations enqueue updates internally so callers never block or need to branch on OS
/// or optionality.
pub trait MediaControls: Send + Sync {
    fn update_track(&self, info: MediaTrackInfo);
    fn update_playback_status(&self, state: PlaybackState);
    fn update_volume(&self, volume: f64);
    fn emit_seeked(&self, position_ms: u64);
    fn is_active(&self) -> bool;
    fn backend_name(&self) -> &'static str;
}

/// Starts the platform's OS media controls backend, falling back cleanly to [`NoopMediaControls`]
/// when the desktop session does not expose one (e.g. headless Linux without D-Bus).
pub async fn start_media_controls(
    engine: Arc<AudioEngine>,
    bridge: Arc<dyn PlaybackHostBridge>,
) -> Arc<dyn MediaControls> {
    start_media_controls_with_window(engine, bridge, None).await
}

/// Starts the backend in the background and returns controls that can be used right away.
pub fn start_media_controls_in_background(
    runtime: &tokio::runtime::Handle,
    engine: Arc<AudioEngine>,
    bridge: Arc<dyn PlaybackHostBridge>,
    raw_window_handle: Option<isize>,
) -> Arc<dyn MediaControls> {
    let controls = Arc::new(LateMediaControls::default());
    let late = Arc::clone(&controls);
    runtime.spawn(async move {
        late.attach(start_media_controls_with_window(engine, bridge, raw_window_handle).await);
    });
    controls
}

/// Starts the platform's OS media controls backend bound to the host window handle when required
/// (e.g. `HWND` for Windows SMTC), falling back cleanly to [`NoopMediaControls`] if unavailable.
pub async fn start_media_controls_with_window(
    engine: Arc<AudioEngine>,
    bridge: Arc<dyn PlaybackHostBridge>,
    raw_window_handle: Option<isize>,
) -> Arc<dyn MediaControls> {
    #[cfg(target_os = "linux")]
    {
        let _ = raw_window_handle;
        match MprisController::start_with_bridge(engine, bridge).await {
            Ok(controller) => {
                tracing::info!(
                    "Initialised the MPRIS D-Bus service: org.mpris.MediaPlayer2.auralune"
                );
                Arc::new(controller)
            }
            Err(e) => {
                tracing::warn!("MPRIS D-Bus unavailable in this session: {e}");
                Arc::new(NoopMediaControls)
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        Arc::new(SmtcMediaControls::start(engine, bridge, raw_window_handle))
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    {
        let _ = (engine, bridge, raw_window_handle);
        Arc::new(NoopMediaControls)
    }
}
