//! Analogue saturation (tube and tape).

use serde::{Deserialize, Serialize};

/// Analogue saturation mode
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SaturatorMode {
    /// Off
    Off,
    /// Vacuum tube (triode) warmth: even harmonics, soft bass
    TubeWarmth,
    /// Tape saturation (symmetric peak rounding): dense, analogue sound
    TapeSaturation,
    /// Stronger harmonic saturation (overdrive / lo-fi excitement)
    Overdrive,
}

impl SaturatorMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Off => "Off",
            Self::TubeWarmth => "TubeWarmth",
            Self::TapeSaturation => "TapeSaturation",
            Self::Overdrive => "Overdrive",
        }
    }

    pub fn display_name(&self) -> &'static str {
        match self {
            Self::Off => "Off (Bypass)",
            Self::TubeWarmth => "Tube Warmth",
            Self::TapeSaturation => "Tape Saturation",
            Self::Overdrive => "Harmonic Saturation (Overdrive)",
        }
    }
}

/// Analogue saturation configuration (Tube & Tape Saturator)
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct SaturatorConfig {
    pub enabled: bool,
    pub mode: SaturatorMode,
    /// Drive factor (1.0 to 5.0, default 1.5)
    pub drive: f32,
    /// Warmth / even-harmonic asymmetry (0.0 to 1.0)
    pub warmth: f32,
    /// Processed-to-clean signal ratio (dry/wet, 0.0 to 1.0)
    pub mix: f32,
}

impl Default for SaturatorConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: SaturatorMode::TubeWarmth,
            drive: 1.5,
            warmth: 0.5,
            mix: 0.75,
        }
    }
}

impl SaturatorConfig {
    pub fn clamped(&self) -> Self {
        let finite = |v: f32, fallback: f32| if v.is_finite() { v } else { fallback };
        Self {
            enabled: self.enabled,
            mode: self.mode,
            drive: finite(self.drive, 1.5).clamp(1.0, 5.0),
            warmth: finite(self.warmth, 0.5).clamp(0.0, 1.0),
            mix: finite(self.mix, 0.75).clamp(0.0, 1.0),
        }
    }

    /// Validates the settings and computes everything that stays the same from sample to sample.
    pub fn prepare(&self) -> PreparedSaturator {
        let Self {
            enabled,
            mode,
            drive,
            warmth,
            mix,
        } = self.clamped();
        PreparedSaturator {
            mode: if enabled { mode } else { SaturatorMode::Off },
            drive,
            tube_positive: 0.4 + 0.3 * warmth,
            tube_negative: 0.2 + 0.1 * warmth,
            dry: 1.0 - mix,
            wet: match mode {
                SaturatorMode::Off => 0.0,
                SaturatorMode::TapeSaturation => {
                    mix * std::f32::consts::FRAC_2_PI / (1.0 + 0.1 * drive)
                }
                SaturatorMode::TubeWarmth => mix / (1.0 + 0.15 * drive),
                SaturatorMode::Overdrive => mix / (drive * 0.4).max(1.0),
            },
        }
    }

    /// Processes a single F32 audio sample using the current saturation mode
    #[inline(always)]
    pub fn process_sample(&self, sample: f32) -> f32 {
        if !sample.is_finite() {
            return 0.0;
        }
        if !self.enabled || self.mode == SaturatorMode::Off {
            return sample;
        }

        let cfg = self.clamped();
        let drive = cfg.drive;
        let warmth = cfg.warmth;
        let mix = cfg.mix;

        let saturated = match self.mode {
            SaturatorMode::Off => sample,
            SaturatorMode::TapeSaturation => {
                // Symmetric tape saturation (hyperbolic tangent curve)
                let x = sample * drive;
                let norm = (2.0 / std::f32::consts::PI) * x.atan();
                // Subtle softening of the extreme peaks
                norm / (1.0 + 0.1 * drive)
            }
            SaturatorMode::TubeWarmth => {
                // Asymmetric tube saturation (adds the 2nd harmonic)
                let x = sample * drive;
                let asym = if x >= 0.0 {
                    x / (1.0 + x * (0.4 + 0.3 * warmth))
                } else {
                    x / (1.0 - x * (0.2 + 0.1 * warmth))
                };
                asym / (1.0 + 0.15 * drive)
            }
            SaturatorMode::Overdrive => {
                // Harder hyperbolic saturation
                let x = sample * drive;
                x.tanh() / (drive * 0.4).max(1.0)
            }
        };

        (1.0 - mix) * sample + mix * saturated
    }
}

/// A [`SaturatorConfig`] ready to run over whole buffers.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PreparedSaturator {
    mode: SaturatorMode,
    drive: f32,
    tube_positive: f32,
    tube_negative: f32,
    /// Gain of the clean signal.
    dry: f32,
    /// Gain of the shaped signal, including the level correction of the mode.
    wet: f32,
}

impl PreparedSaturator {
    /// Whether the samples would leave unchanged.
    pub fn is_bypassed(&self) -> bool {
        self.mode == SaturatorMode::Off
    }

    /// Same result as [`SaturatorConfig::process_sample`] on every sample (within rounding).
    pub fn process_samples_in_place(&self, samples: &mut [f32]) {
        let drive = self.drive;
        match self.mode {
            SaturatorMode::Off => {}
            SaturatorMode::TapeSaturation => self.shape(samples, |s| (s * drive).atan()),
            SaturatorMode::Overdrive => self.shape(samples, |s| (s * drive).tanh()),
            SaturatorMode::TubeWarmth => {
                let (positive, negative) = (self.tube_positive, self.tube_negative);
                self.shape(samples, |s| {
                    let x = s * drive;
                    let bend = if x >= 0.0 { positive } else { negative };
                    x / (1.0 + x.abs() * bend)
                });
            }
        }
    }

    #[inline(always)]
    fn shape(&self, samples: &mut [f32], curve: impl Fn(f32) -> f32) {
        for sample in samples {
            let mixed = self.dry * *sample + self.wet * curve(*sample);
            *sample = if sample.is_finite() { mixed } else { 0.0 };
        }
    }
}
