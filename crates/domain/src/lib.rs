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
    AiModelFile, AiModelInfo, AiTaskType, AnalysisCapabilities, BeatPoint, ChordSegment,
    DetectedNote, StemMixerState, StemSeparationData, TrackChordsData, TrackTranscriptionData,
};
pub use autoplay::{AutoplayCandidate, AutoplaySeed, CamelotKey, rank_candidates};
pub use bookmark::TrackBookmark;
pub use crossfeed::{CrossfeedConfig, CrossfeedPreset};
pub use cue::{CueSheet, CueTrack};
pub use dynamics::{
    CompressorConfig, DynamicsPreset, DynamicsState, LimiterConfig, PreparedSaturator,
    SaturatorConfig, SaturatorMode, StereoWidenerConfig,
};
pub use equalizer::{
    EQUALIZER_FREQUENCIES, EQUALIZER_LABELS, EqualizerPreset, EqualizerPresetCategory,
    EqualizerState,
};
pub use error::DomainError;
pub use m3u::{ImportM3uResult, M3uEntry, M3uPlaylist};
pub use parametric_eq::{
    MAX_PARAMETRIC_FREQ, MAX_PARAMETRIC_GAIN_DB, MAX_PARAMETRIC_Q, MAX_PREAMP_DB,
    MIN_PARAMETRIC_FREQ, MIN_PARAMETRIC_GAIN_DB, MIN_PARAMETRIC_Q, MIN_PREAMP_DB, ParametricBand,
    ParametricEqPreset, ParametricEqState, ParametricFilterType,
};
pub use playlist::Playlist;
pub use queue::{LoopMode, PlaybackQueue, QueueCleanupAction, QueueItem, QueueMutationAck};
pub use renamer::{
    RenamePreviewItem, RenamerTrackInfo, format_pattern_for_track, resolve_renamed_path,
    sanitize_filename_part,
};
pub use replaygain::{ReplayGainConfig, ReplayGainMode};
pub use silence::{SilenceBounds, SilenceScanner, SilenceTrimmingConfig, TrimAction};
pub use smart_playlist::{SmartPlaylist, SmartRule, SmartRules, SmartTrack};
pub use sound_profile::{ProfileSwitch, SoundProfile, plan_switch};
pub use stem_project::{
    ChannelMixSetting, ModelPackInfo, StemChannel, StemProject, StemProjectMix, StemProjectStatus,
    StemQualityTier, default_stem_color, default_stem_label, effective_channel_gain, slider_to_db,
    slider_to_linear_gain,
};
pub use theme::{
    DEFAULT_THEME_ID, Theme, ThemeTokens, builtin_theme, default_themes, upgrade_builtin_theme,
};
pub use transcode::{DspExportSettings, ExportFormat, TimeRange};

use serde::{Deserialize, Serialize};
use std::time::Duration;

/// Audio player state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum PlaybackState {
    #[default]
    Stopped,
    Playing,
    Paused,
}

/// Track identifier in the library.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct TrackId(pub String);

/// Audio track metadata.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TrackMetadata {
    pub id: Option<TrackId>,
    pub uri: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub duration: Option<Duration>,
}

impl TrackMetadata {
    pub fn new(uri: impl Into<String>) -> Self {
        Self {
            id: None,
            uri: uri.into(),
            title: None,
            artist: None,
            album: None,
            duration: None,
        }
    }
}
