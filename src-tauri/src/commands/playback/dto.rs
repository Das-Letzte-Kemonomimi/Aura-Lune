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
    pub spectrum: Vec<f32>,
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
    /// Whether two statuses differ at most in the fields that move while a track plays
    /// (`position_ms` and `spectrum`). Lists every field, so a new one has to be sorted here.
    pub fn same_except_live(&self, other: &Self) -> bool {
        let Self {
            position_ms: _,
            spectrum: _,
            state,
            duration_ms,
            volume,
            pitch_semitones,
            tempo_ratio,
            rate_ratio,
            engine,
            capabilities,
            loop_mode,
            shuffle,
            stop_after_current,
            current_index,
            shuffle_cursor,
            queue_items_revision,
            current_track,
            equalizer_enabled,
            equalizer_bands,
            parametric_eq_enabled,
            compressor_enabled,
            saturator_enabled,
            limiter_enabled,
            clip_detected,
            replaygain_config,
            replaygain_status,
            live_stream_title,
            live_stream_cover_url,
            provider_cover_url,
            is_stems_active,
            active_stem_project_id,
            is_loading,
            processing_stages,
            audio_path,
        } = self;
        *state == other.state
            && *duration_ms == other.duration_ms
            && *volume == other.volume
            && *pitch_semitones == other.pitch_semitones
            && *tempo_ratio == other.tempo_ratio
            && *rate_ratio == other.rate_ratio
            && *engine == other.engine
            && *capabilities == other.capabilities
            && *loop_mode == other.loop_mode
            && *shuffle == other.shuffle
            && *stop_after_current == other.stop_after_current
            && *current_index == other.current_index
            && *shuffle_cursor == other.shuffle_cursor
            && *queue_items_revision == other.queue_items_revision
            && *current_track == other.current_track
            && *equalizer_enabled == other.equalizer_enabled
            && *equalizer_bands == other.equalizer_bands
            && *parametric_eq_enabled == other.parametric_eq_enabled
            && *compressor_enabled == other.compressor_enabled
            && *saturator_enabled == other.saturator_enabled
            && *limiter_enabled == other.limiter_enabled
            && *clip_detected == other.clip_detected
            && *replaygain_config == other.replaygain_config
            && *replaygain_status == other.replaygain_status
            && *live_stream_title == other.live_stream_title
            && *live_stream_cover_url == other.live_stream_cover_url
            && *provider_cover_url == other.provider_cover_url
            && *is_stems_active == other.is_stems_active
            && *active_stem_project_id == other.active_stem_project_id
            && *is_loading == other.is_loading
            && *processing_stages == other.processing_stages
            && *audio_path == other.audio_path
    }
}

/// The small event sent on every tick in between two full statuses.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlaybackProgressDto<'a> {
    pub position_ms: u64,
    pub duration_ms: Option<u64>,
    /// Only when it changed since the previous event.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spectrum: Option<&'a [f32]>,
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
