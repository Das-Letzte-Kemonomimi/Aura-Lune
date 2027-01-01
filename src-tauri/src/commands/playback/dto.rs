//! Playback state as the frontend sees it.

use super::*;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlaybackStatusDto {
    pub state: PlaybackState,
    pub position_ms: u64,
    pub duration_ms: Option<u64>,
    pub volume: f64,
    pub pitch_semitones: f64,
    pub tempo_ratio: f64,
    pub rate_ratio: f64,
    pub engine: DspEngine,
    pub capabilities: DspCapabilities,
    pub loop_mode: LoopMode,
    pub shuffle: bool,
    pub stop_after_current: bool,
    pub current_index: Option<usize>,
    pub shuffle_cursor: usize,
    pub queue_items_revision: u64,
    pub current_track: Option<QueueItem>,
    pub equalizer_enabled: bool,
    pub equalizer_bands: [f64; 10],
    pub parametric_eq_enabled: bool,
    pub compressor_enabled: bool,
    pub saturator_enabled: bool,
    pub limiter_enabled: bool,
    /// A sample above 0 dBFS was seen since the last `reset_clip_indicator`.
    pub clip_detected: bool,
    pub replaygain_config: ReplayGainConfig,
    pub replaygain_status: (f64, f64, bool),
    pub live_stream_title: Option<String>,
    pub live_stream_cover_url: Option<String>,
    pub provider_cover_url: Option<String>,
    pub is_stems_active: bool,
    pub active_stem_project_id: Option<i64>,
    #[serde(default)]
    pub is_loading: bool,
    /// Stages that currently change samples, in signal-chain order. Empty means bit-perfect.
    #[serde(default)]
    pub processing_stages: Vec<ProcessingStage>,
    /// Formats, buffer and latency on the way to the output.
    #[serde(default)]
    pub audio_path: AudioPathInfo,
}

impl PlaybackStatusDto {
    /// Whether two statuses differ at most in the field that moves while a track plays
    /// (`position_ms`).
    pub fn same_except_live(&self, other: &Self) -> bool {
        let at_same_position = Self {
            position_ms: other.position_ms,
            ..self.clone()
        };
        at_same_position == *other
    }
}

/// The small event sent on every tick in between two full statuses.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlaybackProgressDto {
    pub position_ms: u64,
    pub duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SampleTrackDto {
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub genre: Option<String>,
}
