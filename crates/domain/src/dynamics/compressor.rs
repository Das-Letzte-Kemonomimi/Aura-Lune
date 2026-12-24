//! The dynamic range compressor.

use serde::{Deserialize, Serialize};

/// Dynamic range compressor configuration
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CompressorConfig {
    pub enabled: bool,
    /// Compression threshold in dBFS (-60.0 to 0.0, default -18.0)
    pub threshold_db: f32,
    /// Compression ratio (1.0:1 to 20.0:1, default 3.0)
    pub ratio: f32,
    /// Soft knee vs hard knee
    pub soft_knee: bool,
    /// Makeup gain in dB (0.0 to +24.0 dB)
    pub makeup_gain_db: f32,
}

impl Default for CompressorConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            threshold_db: -18.0,
            ratio: 3.0,
            soft_knee: true,
            makeup_gain_db: 3.0,
        }
    }
}

impl CompressorConfig {
    pub fn clamped(&self) -> Self {
        let finite = |v: f32, fallback: f32| if v.is_finite() { v } else { fallback };
        Self {
            enabled: self.enabled,
            threshold_db: finite(self.threshold_db, -18.0).clamp(-60.0, 0.0),
            ratio: finite(self.ratio, 3.0).clamp(1.0, 20.0),
            soft_knee: self.soft_knee,
            makeup_gain_db: finite(self.makeup_gain_db, 3.0).clamp(0.0, 24.0),
        }
    }

    /// Converts the dBFS threshold to a linear amplitude [0.0, 1.0] for GStreamer `audiodynamic`
    pub fn linear_threshold(&self) -> f32 {
        let clamped_db = self.clamped().threshold_db;
        10.0f32.powf(clamped_db / 20.0)
    }

    /// Converts the makeup gain in dB to a linear volume multiplier
    pub fn linear_makeup_gain(&self) -> f64 {
        let clamped_db = self.clamped().makeup_gain_db;
        10.0f64.powf(clamped_db as f64 / 20.0)
    }
}
