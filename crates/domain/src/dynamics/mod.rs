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

/// Combined Dynamics Studio state (Compressor + Saturator + Limiter)
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
pub struct DynamicsState {
    pub compressor: CompressorConfig,
    pub saturator: SaturatorConfig,
    pub limiter: LimiterConfig,
}
