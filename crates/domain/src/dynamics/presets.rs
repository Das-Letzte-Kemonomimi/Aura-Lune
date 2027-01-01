//! The built-in presets.

use super::{CompressorConfig, DynamicsState, LimiterConfig, SaturatorConfig, SaturatorMode};
use serde::{Deserialize, Serialize};

/// Built-in Dynamics Studio preset
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DynamicsPreset {
    pub id: String,
    pub name: String,
    pub description: String,
    pub state: DynamicsState,
}

impl DynamicsPreset {
    fn new(id: &str, name: &str, description: &str, state: DynamicsState) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            description: description.into(),
            state,
        }
    }

    pub fn default_presets() -> Vec<Self> {
        use SaturatorMode::{Off, Overdrive, TapeSaturation, TubeWarmth};
        vec![
            Self::new(
                "vintage-tube",
                "Vintage Tube Amplifier",
                "Warm triode saturation of even harmonics with gentle 2:1 compression.",
                DynamicsState {
                    compressor: compressor(-16.0, 2.2, 2.5),
                    saturator: saturator(TubeWarmth, 1.8, 0.65, 0.8),
                    limiter: LimiterConfig::default(),
                },
            ),
            Self::new(
                "analog-tape",
                "Warm Analog Tape Deck",
                "Dense analog bass, softened treble and the tight dynamics of magnetic tape.",
                DynamicsState {
                    compressor: compressor(-14.0, 3.0, 3.0),
                    saturator: saturator(TapeSaturation, 2.2, 0.4, 0.85),
                    limiter: LimiterConfig::default(),
                },
            ),
            Self::new(
                "vocal-broadcast",
                "Anime Broadcast & Radio",
                "Articulate vocals, tight broadcast-style compression and optimal speech and singing intelligibility.",
                DynamicsState {
                    compressor: compressor(-20.0, 4.5, 5.0),
                    saturator: saturator(TubeWarmth, 1.3, 0.3, 0.5),
                    limiter: LimiterConfig::default(),
                },
            ),
            Self::new(
                "lofi-crunch",
                "Lo-Fi Crunchy Vinyl",
                "Heavier harmonic saturation for a vinyl and lo-fi hip-hop aesthetic.",
                DynamicsState {
                    compressor: CompressorConfig {
                        soft_knee: false,
                        ..compressor(-12.0, 3.5, 2.0)
                    },
                    saturator: saturator(Overdrive, 2.6, 0.7, 0.7),
                    limiter: LimiterConfig::default(),
                },
            ),
            Self::new(
                "ear-safe",
                "Headphone Hearing Protection",
                "Subtle dynamics levelling and an active limiter that shields your ears from sudden loudness spikes.",
                DynamicsState {
                    compressor: compressor(-10.0, 1.8, 1.0),
                    saturator: SaturatorConfig {
                        enabled: false,
                        ..saturator(Off, 1.0, 0.0, 0.0)
                    },
                    limiter: LimiterConfig {
                        enabled: true,
                        ceiling_db: -0.5,
                    },
                },
            ),
            Self::new(
                "bypass",
                "Direct Bypass",
                "All dynamics and saturation modules off (bit-perfect).",
                DynamicsState::default(),
            ),
        ]
    }
}

fn compressor(threshold_db: f32, ratio: f32, makeup_gain_db: f32) -> CompressorConfig {
    CompressorConfig {
        enabled: true,
        threshold_db,
        ratio,
        soft_knee: true,
        makeup_gain_db,
    }
}

fn saturator(mode: SaturatorMode, drive: f32, warmth: f32, mix: f32) -> SaturatorConfig {
    SaturatorConfig {
        enabled: true,
        mode,
        drive,
        warmth,
        mix,
    }
}
