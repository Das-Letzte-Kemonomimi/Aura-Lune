//! The "bit-perfect" rule: which processing stages change sample values between the decoder and
//! the audio output.
//!
//! The rule covers what the player does to the audio. What the system sound server does after the
//! stream leaves the app (mixing, resampling to the device rate) is outside its view.

use crate::dynamics::{SaturatorConfig, SaturatorMode, StereoWidenerConfig};
use crate::replaygain::ReplayGainMode;
use serde::{Deserialize, Serialize};

/// Gains, ratios and decibel values closer to neutral than this count as neutral.
const NEUTRAL_TOLERANCE: f64 = 1e-4;

/// A stage that changes sample values. Variants are listed in signal-chain order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProcessingStage {
    StemMixer,
    ReplayGain,
    Crossfade,
    Resample,
    DspEngine,
    PitchTempo,
    Reverb,
    GraphicEq,
    Preamp,
    ParametricEq,
    BassBoost,
    Compressor,
    Saturator,
    StereoWidener,
    Crossfeed,
    Limiter,
    Volume,
}

/// What the engine currently does to the signal. The default is a path that changes nothing.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SignalPath {
    /// Separated stems are being mixed together instead of the original file.
    pub stems_active: bool,
    /// Two tracks are being mixed into each other.
    pub crossfade_active: bool,
    /// The file's sample rate is higher than the processing chain takes, so it is converted down.
    pub resampled: bool,
    /// A time-stretching engine (Rubber Band, SoundTouch) processes the audio, even at neutral
    /// settings.
    pub dsp_engine_active: bool,
    pub tempo_ratio: f64,
    pub pitch_semitones: f64,
    pub rate_ratio: f64,
    /// Reverb is switched on and linked into the pipeline.
    pub reverb_active: bool,
    pub graphic_eq_enabled: bool,
    /// The preamp gain actually applied: the user preamp plus the preamps of the enabled EQs.
    pub preamp_db: f64,
    pub parametric_eq_enabled: bool,
    pub parametric_eq_bands: usize,
    pub bass_boost_db: f64,
    pub compressor_enabled: bool,
    pub saturator: SaturatorConfig,
    pub stereo_widener: StereoWidenerConfig,
    /// Crossfeed is switched on and its element is available.
    pub crossfeed_active: bool,
    pub replaygain_mode: ReplayGainMode,
    /// The limiter runs, by the user switch or ReplayGain clipping protection.
    pub limiter_active: bool,
    /// Player volume, 1.0 = unity.
    pub volume: f64,
}

impl Default for SignalPath {
    fn default() -> Self {
        Self {
            stems_active: false,
            crossfade_active: false,
            resampled: false,
            dsp_engine_active: false,
            tempo_ratio: 1.0,
            pitch_semitones: 0.0,
            rate_ratio: 1.0,
            reverb_active: false,
            graphic_eq_enabled: false,
            preamp_db: 0.0,
            parametric_eq_enabled: false,
            parametric_eq_bands: 0,
            bass_boost_db: 0.0,
            compressor_enabled: false,
            saturator: SaturatorConfig::default(),
            stereo_widener: StereoWidenerConfig::default(),
            crossfeed_active: false,
            replaygain_mode: ReplayGainMode::Off,
            limiter_active: false,
            volume: 1.0,
        }
    }
}

/// Every stage that currently changes samples, in signal-chain order. Empty means bit-perfect.
pub fn active_stages(path: &SignalPath) -> Vec<ProcessingStage> {
    let differs = |value: f64, neutral: f64| (value - neutral).abs() > NEUTRAL_TOLERANCE;
    // Without an engine the tempo, pitch and rate values are stored but not applied.
    let pitch_tempo = path.dsp_engine_active
        && (differs(path.tempo_ratio, 1.0)
            || differs(path.pitch_semitones, 0.0)
            || differs(path.rate_ratio, 1.0));
    let saturator = path.saturator.enabled && path.saturator.mode != SaturatorMode::Off;
    let widener = path.stereo_widener.enabled && path.stereo_widener.width > 0.0;
    let parametric_eq = path.parametric_eq_enabled && path.parametric_eq_bands > 0;

    use ProcessingStage as Stage;
    [
        (path.stems_active, Stage::StemMixer),
        (
            path.replaygain_mode != ReplayGainMode::Off,
            Stage::ReplayGain,
        ),
        (path.crossfade_active, Stage::Crossfade),
        (path.resampled, Stage::Resample),
        (path.dsp_engine_active, Stage::DspEngine),
        (pitch_tempo, Stage::PitchTempo),
        (path.reverb_active, Stage::Reverb),
        (path.graphic_eq_enabled, Stage::GraphicEq),
        (differs(path.preamp_db, 0.0), Stage::Preamp),
        (parametric_eq, Stage::ParametricEq),
        (path.bass_boost_db > NEUTRAL_TOLERANCE, Stage::BassBoost),
        (path.compressor_enabled, Stage::Compressor),
        (saturator, Stage::Saturator),
        (widener, Stage::StereoWidener),
        (path.crossfeed_active, Stage::Crossfeed),
        (path.limiter_active, Stage::Limiter),
        (differs(path.volume, 1.0), Stage::Volume),
    ]
    .into_iter()
    .filter_map(|(active, stage)| active.then_some(stage))
    .collect()
}
