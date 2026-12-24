mod dynamics;
mod equalizer;
mod params;
mod presets;
mod replaygain;

use super::error::CommandError;
use crate::AppState;
use crate::commands::playback::{PlaybackStatusDto, snapshot_status};
use audio_engine::{
    AnalysisError, AudioEngine, ReplayGainAnalysisResult, analyze_track_replaygain,
    write_replaygain_tags_to_file,
};
use domain::crossfeed::CrossfeedConfig;
use domain::equalizer::EqualizerPreset;
use domain::replaygain::ReplayGainConfig;
use domain::silence::SilenceTrimmingConfig;
use domain::{DynamicsPreset, DynamicsState, ParametricEqPreset, ParametricEqState};
use dsp_api::{DspEngine, DspParams};
use serde::{Deserialize, Serialize};
use storage::DspPresetRecord;
use tauri::State;
use tracing::{info, warn};

pub use dynamics::*;
use equalizer::set_equalizer_bands_inner;
pub use equalizer::*;
pub use params::*;
pub use presets::*;
pub use replaygain::*;

// ----------------------------------------------------------------------------
// Tauri Command Handlers
// ----------------------------------------------------------------------------
