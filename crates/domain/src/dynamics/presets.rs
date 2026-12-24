//! The built-in presets.

use super::*;

/// Built-in Dynamics Studio preset
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DynamicsPreset {
    pub id: String,
    pub name: String,
    pub description: String,
    pub state: DynamicsState,
}

impl DynamicsPreset {
    pub fn default_presets() -> Vec<Self> {
        vec![
            Self {
                id: "vintage-tube".into(),
                name: "Vintage Tube Amplifier".into(),
                description: "Warm triode saturation of even harmonics with gentle 2:1 compression.".into(),
                state: DynamicsState {
                    compressor: CompressorConfig {
                        enabled: true,
                        threshold_db: -16.0,
                        ratio: 2.2,
                        soft_knee: true,
                        makeup_gain_db: 2.5,
                    },
                    saturator: SaturatorConfig {
                        enabled: true,
                        mode: SaturatorMode::TubeWarmth,
                        drive: 1.8,
                        warmth: 0.65,
                        mix: 0.8,
                    },
                    limiter: LimiterConfig {
                        enabled: true,
                        ceiling_db: -0.2,
                    },
                },
            },
            Self {
                id: "analog-tape".into(),
                name: "Warm Analog Tape Deck".into(),
                description: "Dense analog bass, softened treble and the tight dynamics of magnetic tape.".into(),
                state: DynamicsState {
                    compressor: CompressorConfig {
                        enabled: true,
                        threshold_db: -14.0,
                        ratio: 3.0,
                        soft_knee: true,
                        makeup_gain_db: 3.0,
                    },
                    saturator: SaturatorConfig {
                        enabled: true,
                        mode: SaturatorMode::TapeSaturation,
                        drive: 2.2,
                        warmth: 0.4,
                        mix: 0.85,
                    },
                    limiter: LimiterConfig {
                        enabled: true,
                        ceiling_db: -0.2,
                    },
                },
            },
            Self {
                id: "vocal-broadcast".into(),
                name: "Anime Broadcast & Radio".into(),
                description: "Articulate vocals, tight broadcast-style compression and optimal speech and singing intelligibility.".into(),
                state: DynamicsState {
                    compressor: CompressorConfig {
                        enabled: true,
                        threshold_db: -20.0,
                        ratio: 4.5,
                        soft_knee: true,
                        makeup_gain_db: 5.0,
                    },
                    saturator: SaturatorConfig {
                        enabled: true,
                        mode: SaturatorMode::TubeWarmth,
                        drive: 1.3,
                        warmth: 0.3,
                        mix: 0.5,
                    },
                    limiter: LimiterConfig {
                        enabled: true,
                        ceiling_db: -0.2,
                    },
                },
            },
            Self {
                id: "lofi-crunch".into(),
                name: "Lo-Fi Crunchy Vinyl".into(),
                description: "Heavier harmonic saturation for a vinyl and lo-fi hip-hop aesthetic.".into(),
                state: DynamicsState {
                    compressor: CompressorConfig {
                        enabled: true,
                        threshold_db: -12.0,
                        ratio: 3.5,
                        soft_knee: false,
                        makeup_gain_db: 2.0,
                    },
                    saturator: SaturatorConfig {
                        enabled: true,
                        mode: SaturatorMode::Overdrive,
                        drive: 2.6,
                        warmth: 0.7,
                        mix: 0.7,
                    },
                    limiter: LimiterConfig {
                        enabled: true,
                        ceiling_db: -0.2,
                    },
                },
            },
            Self {
                id: "ear-safe".into(),
                name: "Headphone Hearing Protection".into(),
                description: "Subtle dynamics levelling and an active limiter that shields your ears from sudden loudness spikes.".into(),
                state: DynamicsState {
                    compressor: CompressorConfig {
                        enabled: true,
                        threshold_db: -10.0,
                        ratio: 1.8,
                        soft_knee: true,
                        makeup_gain_db: 1.0,
                    },
                    saturator: SaturatorConfig {
                        enabled: false,
                        mode: SaturatorMode::Off,
                        drive: 1.0,
                        warmth: 0.0,
                        mix: 0.0,
                    },
                    limiter: LimiterConfig {
                        enabled: true,
                        ceiling_db: -0.5,
                    },
                },
            },
            Self {
                id: "bypass".into(),
                name: "Direct Bypass".into(),
                description: "All dynamics and saturation modules off (bit-perfect).".into(),
                state: DynamicsState::default(),
            },
        ]
    }
}
