#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

pub mod album_grouping;
pub mod analysis;
pub mod artist_credit;
pub mod artist_directory;
pub mod audio_report;
pub mod autoeq;
pub mod autoplay;
pub mod bit_perfect;
pub mod bookmark;
pub mod credits;
pub mod crossfade;
pub mod crossfeed;
pub mod cue;
pub mod describe;
pub mod device;
pub mod dynamics;
pub mod equalizer;
pub mod error;
pub mod fnv;
pub mod genre;
pub mod library_dedupe;
pub mod listening;
pub mod m3u;
pub mod online_match;
pub mod output_path;
pub mod parametric_eq;
pub mod paths;
pub mod percent;
pub mod playlist;
pub mod queue;
pub mod recap_range;
pub mod redact;
pub mod release_match;
pub mod release_year;
pub mod renamer;
pub mod replaygain;
pub mod silence;
pub mod similarity;
pub mod smart_playlist;
pub mod sound_matrix;
pub mod sound_profile;
pub mod stem_project;
pub mod theme;
pub mod transcode;
pub mod version;
pub mod vocals;
pub mod window;
pub mod youtube_url;

pub use analysis::{
    AiModelFile, AiModelInfo, AnalysisCapabilities, StemMixerState, StemSeparationData,
};
pub use autoplay::CamelotKey;
pub use bookmark::TrackBookmark;
pub use crossfeed::CrossfeedConfig;
pub use cue::CueSheet;
pub use dynamics::{DynamicsPreset, DynamicsState};
pub use equalizer::EqualizerState;
pub use error::DomainError;
pub use m3u::{ImportM3uResult, M3uEntry, M3uPlaylist};
pub use parametric_eq::{
    MAX_PARAMETRIC_FREQ, MAX_PARAMETRIC_GAIN_DB, MAX_PREAMP_DB, MIN_PARAMETRIC_FREQ,
    MIN_PARAMETRIC_GAIN_DB, MIN_PARAMETRIC_Q, ParametricEqPreset, ParametricEqState,
    ParametricFilterType,
};
pub use playlist::Playlist;
pub use queue::{LoopMode, PlaybackQueue, QueueItem};
pub use replaygain::ReplayGainConfig;
pub use silence::{SilenceBounds, SilenceScanner, SilenceTrimmingConfig};
pub use sound_profile::{ProfileSwitch, SoundProfile, plan_switch};
pub use stem_project::{
    ChannelMixSetting, ModelPackInfo, StemChannel, StemProject, StemProjectMix, StemProjectStatus,
    StemQualityTier, default_stem_color, default_stem_label, effective_channel_gain,
};
pub use theme::{DEFAULT_THEME_ID, Theme, builtin_theme, default_themes, upgrade_builtin_theme};

use serde::{Deserialize, Serialize};

/// Audio player state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum PlaybackState {
    #[default]
    Stopped,
    Playing,
    Paused,
}
