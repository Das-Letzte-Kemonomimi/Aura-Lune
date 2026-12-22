//! No-op media controls backend for headless sessions, tests, and unsupported OSes.

use super::{MediaControls, MediaTrackInfo};
use domain::PlaybackState;

/// Silent [`MediaControls`] implementation that accepts all calls without side effects.
#[derive(Debug, Default, Clone, Copy)]
pub struct NoopMediaControls;

impl MediaControls for NoopMediaControls {
    fn update_track(&self, _info: MediaTrackInfo) {}

    fn update_playback_status(&self, _state: PlaybackState) {}

    fn update_volume(&self, _volume: f64) {}

    fn emit_seeked(&self, _position_ms: u64) {}

    fn is_active(&self) -> bool {
        false
    }

    fn backend_name(&self) -> &'static str {
        "None"
    }
}
