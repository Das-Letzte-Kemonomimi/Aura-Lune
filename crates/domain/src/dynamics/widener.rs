//! The stereo widener.

use serde::{Deserialize, Serialize};

/// Stereo base widening configuration (Stereo Widener / Stereo Stage)
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct StereoWidenerConfig {
    pub enabled: bool,
    /// Widening amount from 0.0 (0%, no change) to 1.0 (100%, maximum stage width)
    pub width: f32,
}

impl Default for StereoWidenerConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            width: 0.15,
        }
    }
}

impl StereoWidenerConfig {
    pub fn new(enabled: bool, width: f32) -> Self {
        let width = if width.is_finite() {
            width.clamp(0.0, 1.0)
        } else {
            0.0
        };
        Self { enabled, width }
    }

    /// Widens interleaved stereo samples in a mid-side (M/S) matrix; a trailing half frame is left
    /// alone.
    pub fn process_stereo_in_place(&self, samples: &mut [f32]) {
        if !self.enabled || !self.width.is_finite() || self.width <= 0.0 {
            return;
        }
        // Halves the sum and trims the gain, which prevents clipping at a wide stereo base.
        let mid_gain = 0.5 / (1.0 + self.width * 0.2);
        // From no change up to +120% stereo width.
        let side_gain = mid_gain * (1.0 + self.width * 1.2);
        for frame in samples.as_chunks_mut::<2>().0 {
            let mid = (frame[0] + frame[1]) * mid_gain;
            let side = (frame[0] - frame[1]) * side_gain;
            *frame = [mid + side, mid - side];
        }
    }
}
