//! Shared DSP contract, parameter models and math conversions.

#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// DSP operation errors.
#[derive(Debug, Error, PartialEq)]
pub enum DspError {
    #[error("Invalid parameter: {0}")]
    InvalidParameter(String),
    #[error("Audio format configuration error: {0}")]
    FormatError(String),
    #[error("Internal error in processor {engine}: {message}")]
    Internal {
        engine: &'static str,
        message: String,
    },
}

/// DSP engines available for pitch and tempo changes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum DspEngine {
    #[default]
    Bypass,
    /// Rubber Band's faster engine (R2). Keeps the plain name that saved settings use.
    RubberBand,
    /// Rubber Band's finer engine (R3): better sound for much more CPU.
    RubberBandR3,
    SoundTouch,
}

impl DspEngine {
    /// Every engine that processes the sound, so all but `Bypass`.
    pub const TIME_STRETCHERS: [DspEngine; 3] = [
        DspEngine::RubberBand,
        DspEngine::RubberBandR3,
        DspEngine::SoundTouch,
    ];

    /// Name stored in settings and presets and sent to the UI.
    pub fn as_str(self) -> &'static str {
        match self {
            DspEngine::Bypass => "Bypass",
            DspEngine::RubberBand => "RubberBand",
            DspEngine::RubberBandR3 => "RubberBandR3",
            DspEngine::SoundTouch => "SoundTouch",
        }
    }

    /// Case-insensitive name lookup; an unknown name means `Bypass`.
    pub fn from_name(name: &str) -> Self {
        Self::TIME_STRETCHERS
            .into_iter()
            .find(|engine| name.eq_ignore_ascii_case(engine.as_str()))
            .unwrap_or(DspEngine::Bypass)
    }
}

impl std::fmt::Display for DspEngine {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Capabilities and limits of the selected DSP engine.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DspCapabilities {
    pub engine: DspEngine,
    pub name: String,
    pub min_pitch_semitones: f64,
    pub max_pitch_semitones: f64,
    pub min_tempo_ratio: f64,
    pub max_tempo_ratio: f64,
    pub supports_formants: bool,
    pub description: String,
}

/// Rate limits, the same for every engine.
pub const MIN_RATE_RATIO: f64 = 0.15;
pub const MAX_RATE_RATIO: f64 = 4.0;

/// The numeric ranges an engine accepts, available without allocating.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DspLimits {
    pub min_pitch_semitones: f64,
    pub max_pitch_semitones: f64,
    pub min_tempo_ratio: f64,
    pub max_tempo_ratio: f64,
}

impl DspEngine {
    pub const fn limits(self) -> DspLimits {
        match self {
            DspEngine::Bypass | DspEngine::RubberBand | DspEngine::RubberBandR3 => DspLimits {
                min_pitch_semitones: -24.0,
                max_pitch_semitones: 24.0,
                min_tempo_ratio: MIN_RATE_RATIO,
                max_tempo_ratio: MAX_RATE_RATIO,
            },
            DspEngine::SoundTouch => DspLimits {
                min_pitch_semitones: -12.0,
                max_pitch_semitones: 12.0,
                min_tempo_ratio: 0.5,
                max_tempo_ratio: 2.0,
            },
        }
    }

    /// Everything the UI shows about the engine. Allocates; use [`Self::limits`] on audio paths.
    pub fn capabilities(self) -> DspCapabilities {
        let limits = self.limits();
        let (name, description) = match self {
            DspEngine::Bypass => (
                "Direct Bypass (No DSP)",
                "Bit-perfect direct stream without DSP (zero CPU overhead)",
            ),
            DspEngine::RubberBand => (
                "Rubber Band R2",
                "Fast Rubber Band engine (crisp transients, low CPU overhead, tempo down to 15%)",
            ),
            DspEngine::RubberBandR3 => (
                "Rubber Band R3",
                "Finer Rubber Band engine (cleaner vocals and bass, high CPU use, tempo down to 15%)",
            ),
            DspEngine::SoundTouch => (
                "SoundTouch",
                "Lightweight SoundTouch engine (low CPU overhead)",
            ),
        };
        DspCapabilities {
            engine: self,
            name: name.to_string(),
            min_pitch_semitones: limits.min_pitch_semitones,
            max_pitch_semitones: limits.max_pitch_semitones,
            min_tempo_ratio: limits.min_tempo_ratio,
            max_tempo_ratio: limits.max_tempo_ratio,
            supports_formants: false,
            description: description.to_string(),
        }
    }
}

/// Audio stream format for the DSP processor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioFormat {
    pub sample_rate: u32,
    pub channels: u32,
}

impl AudioFormat {
    pub fn new(sample_rate: u32, channels: u32) -> Result<Self, DspError> {
        if sample_rate == 0 {
            return Err(DspError::FormatError("Sample rate must be > 0".to_string()));
        }
        if channels == 0 || channels > 16 {
            return Err(DspError::FormatError(
                "Channel count must be within 1..=16".to_string(),
            ));
        }
        Ok(Self {
            sample_rate,
            channels,
        })
    }
}

/// DSP processing parameters.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct DspParams {
    /// DSP engine.
    pub engine: DspEngine,
    /// Pitch in semitones (0.0 = no change, e.g. -12.0 to +12.0).
    pub pitch_semitones: f64,
    /// Tempo multiplier (1.0 = normal length, 0.5 = 2x slower, 2.0 = 2x faster).
    pub tempo_ratio: f64,
    /// Rate multiplier (tempo and pitch change together, 1.0 = normal).
    pub rate_ratio: f64,
}

impl Default for DspParams {
    fn default() -> Self {
        Self {
            engine: DspEngine::default(),
            pitch_semitones: 0.0,
            tempo_ratio: 1.0,
            rate_ratio: 1.0,
        }
    }
}

impl DspParams {
    pub fn new(
        engine: DspEngine,
        pitch_semitones: f64,
        tempo_ratio: f64,
        rate_ratio: f64,
    ) -> Result<Self, DspError> {
        let params = Self {
            engine,
            pitch_semitones,
            tempo_ratio,
            rate_ratio,
        };
        params.validate()?;
        Ok(params)
    }

    /// Validates the parameter ranges against the selected engine's limits. Runs under the audio
    /// lock, so valid parameters must not allocate.
    pub fn validate(&self) -> Result<(), DspError> {
        let limits = self.engine.limits();
        // A range never contains NaN, so these checks refuse it too.
        if !(limits.min_pitch_semitones..=limits.max_pitch_semitones)
            .contains(&self.pitch_semitones)
        {
            return Err(DspError::InvalidParameter(format!(
                "pitch_semitones ({}) outside the allowed range [{:.1}, {:.1}] for {}",
                self.pitch_semitones,
                limits.min_pitch_semitones,
                limits.max_pitch_semitones,
                self.engine
            )));
        }
        if !(limits.min_tempo_ratio..=limits.max_tempo_ratio).contains(&self.tempo_ratio) {
            return Err(DspError::InvalidParameter(format!(
                "tempo_ratio ({}) outside the allowed range [{:.2}, {:.2}] for {}",
                self.tempo_ratio, limits.min_tempo_ratio, limits.max_tempo_ratio, self.engine
            )));
        }
        if !(MIN_RATE_RATIO..=MAX_RATE_RATIO).contains(&self.rate_ratio) {
            return Err(DspError::InvalidParameter(format!(
                "rate_ratio ({}) outside the allowed range [0.15, 4.0]",
                self.rate_ratio
            )));
        }
        Ok(())
    }

    /// The same settings for `engine`, moved into the ranges it accepts.
    #[must_use]
    pub fn for_engine(self, engine: DspEngine) -> Self {
        let limits = engine.limits();
        Self {
            engine,
            pitch_semitones: self
                .pitch_semitones
                .clamp(limits.min_pitch_semitones, limits.max_pitch_semitones),
            tempo_ratio: self
                .tempo_ratio
                .clamp(limits.min_tempo_ratio, limits.max_tempo_ratio),
            rate_ratio: self.rate_ratio.clamp(MIN_RATE_RATIO, MAX_RATE_RATIO),
        }
    }

    /// Computes the linear pitch multiplier ($2^{semitones / 12}$).
    pub fn pitch_scale(&self) -> f64 {
        semitones_to_pitch_ratio(self.pitch_semitones)
    }

    /// Whether the pitch, tempo and rate sound the same as those of `other`, whatever the engine.
    pub fn same_sound(&self, other: &Self) -> bool {
        (self.pitch_semitones - other.pitch_semitones).abs() < 1e-4
            && (self.tempo_ratio - other.tempo_ratio).abs() < 1e-4
            && (self.rate_ratio - other.rate_ratio).abs() < 1e-4
    }

    /// Checks whether the parameters mean no change to the sound (Bypass).
    pub fn is_bypass(&self) -> bool {
        self.engine == DspEngine::Bypass || self.same_sound(&Self::default())
    }

    /// Seconds of the track played per second of output.
    pub fn speed(&self) -> f64 {
        if self.is_bypass() {
            1.0
        } else {
            (self.tempo_ratio * self.rate_ratio).max(0.01)
        }
    }
}

/// Converts pitch from semitones to a linear multiplier (scale).
///
/// Formula: $scale = 2^{\frac{semitones}{12}}$.
#[inline]
pub fn semitones_to_pitch_ratio(semitones: f64) -> f64 {
    2.0f64.powf(semitones / 12.0)
}

/// Common interface of the DSP processors.
pub trait AudioProcessor: Send {
    /// Returns the engine name.
    fn name(&self) -> &'static str;

    /// Prepares the processor for the given sample format.
    fn prepare(&mut self, format: AudioFormat, max_block_frames: usize) -> Result<(), DspError>;

    /// Updates the DSP parameters on the fly.
    fn set_params(&mut self, params: DspParams) -> Result<(), DspError>;

    /// Processes an input block of interleaved f32 samples and appends what is ready to `output`:
    /// nothing at all while the engine still fills its buffers.
    fn process(&mut self, input: &[f32], output: &mut Vec<f32>) -> Result<(), DspError>;

    /// Returns the engine latency in frames.
    fn latency_frames(&self) -> usize;

    /// Resets the internal filter state (e.g. after a seek).
    fn reset(&mut self) -> Result<(), DspError>;

    /// Appends what the processor still holds at the end of a track (EOS).
    fn drain(&mut self, output: &mut Vec<f32>) -> Result<(), DspError>;
}
