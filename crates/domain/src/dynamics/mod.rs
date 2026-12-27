//! The Dynamics Studio: compressor, saturator, limiter and stereo widener settings.

mod compressor;
mod limiter;
mod presets;
mod saturator;
mod widener;

pub use compressor::CompressorConfig;
pub use limiter::LimiterConfig;
pub use presets::DynamicsPreset;
pub use saturator::{PreparedSaturator, SaturatorConfig, SaturatorMode};
use serde::{Deserialize, Serialize};
pub use widener::StereoWidenerConfig;

/// `app_settings` key with the saved compressor and saturator (JSON).
pub const DYNAMICS_SETTING_KEY: &str = "dynamics_state";

/// Combined Dynamics Studio state (Compressor + Saturator + Limiter)
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
pub struct DynamicsState {
    pub compressor: CompressorConfig,
    pub saturator: SaturatorConfig,
    pub limiter: LimiterConfig,
}

/// What `DYNAMICS_SETTING_KEY` holds. The limiter has a setting of its own.
#[derive(Deserialize)]
struct SavedDynamics {
    compressor: CompressorConfig,
    saturator: SaturatorConfig,
}

impl DynamicsState {
    /// This state with the saved compressor and saturator, clamped to their valid ranges.
    pub fn with_saved_json(self, json: &str) -> Result<Self, serde_json::Error> {
        let saved: SavedDynamics = serde_json::from_str(json)?;
        Ok(Self {
            compressor: saved.compressor.clamped(),
            saturator: saved.saturator.clamped(),
            limiter: self.limiter,
        })
    }
}
