//! Cross-platform OS media controls trait (MPRIS on Linux, SMTC on Windows, no-op fallback).

use crate::bridge::PlaybackHostBridge;
use audio_engine::AudioEngine;
use domain::PlaybackState;
use std::sync::Arc;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux::MprisController;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows::SmtcMediaControls;

mod late;
pub use late::LateMediaControls;

#[cfg(not(target_os = "windows"))]
mod noop;
#[cfg(not(target_os = "windows"))]
use noop::NoopMediaControls;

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
        late.attach(connect(engine, bridge, raw_window_handle).await);
    });
    controls
}

/// Connects to the platform's OS media controls, bound to the host window handle when required
/// (e.g. `HWND` for Windows SMTC), falling back cleanly to no-op controls if unavailable.
#[cfg_attr(
    not(target_os = "linux"),
    expect(clippy::unused_async, reason = "only the D-Bus service is awaited")
)]
async fn connect(
    engine: Arc<AudioEngine>,
    bridge: Arc<dyn PlaybackHostBridge>,
    raw_window_handle: Option<isize>,
) -> Arc<dyn MediaControls> {
    #[cfg(target_os = "linux")]
    {
        let _ = raw_window_handle;
        match MprisController::start(engine, bridge).await {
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
