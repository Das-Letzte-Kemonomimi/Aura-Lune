mod dynamics;
mod equalizer;
mod params;
mod presets;
mod replaygain;

use super::error::CommandError;
use crate::AppState;
use crate::commands::playback::{PlaybackStatusDto, snapshot_status};
use audio_engine::{AudioEngine, AudioEngineError};
use domain::crossfeed::CrossfeedConfig;
use domain::equalizer::EqualizerPreset;
use domain::silence::SilenceTrimmingConfig;
use domain::{DynamicsPreset, DynamicsState, ParametricEqPreset, ParametricEqState};
use dsp_api::{DspEngine, DspParams};
use storage::DspPresetRecord;
use tauri::State;
use tracing::info;

pub use dynamics::*;
pub use equalizer::*;
pub use params::*;
pub use presets::*;
pub use replaygain::*;
