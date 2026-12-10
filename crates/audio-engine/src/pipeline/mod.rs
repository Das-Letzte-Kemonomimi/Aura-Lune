//! The main GStreamer player pipeline with a dynamic DSP processor.
//!
//! `AudioEngine` is defined here (shared state, event types, helpers);
//! its methods are grouped by theme in submodules (separate `impl AudioEngine` blocks):
//! `graph`, `source`, `transport`, `fades`, `dsp`, `bus`, `queue_ops`, `equalizer`, `effects`,
//! `output`.
//!
//! Lock order: `inner` may be held while taking `queue`, never the reverse.

mod bus;
mod deck;
mod dsp;
mod effects;
mod equalizer;
mod fades;
mod gapless;
mod graph;
mod output;
mod probes;
mod queue_ops;
mod snapshot;
mod source;
mod transport;

pub use snapshot::EngineStatusSnapshot;

use crate::error::AudioEngineError;
use crate::sync::LockExt;
use crossbeam_utils::atomic::AtomicCell;
use domain::analysis::{StemMixerState, StemSeparationData};
use domain::crossfeed::CrossfeedConfig;
use domain::dynamics::{DynamicsState, SaturatorConfig};
use domain::equalizer::EqualizerState;
use domain::parametric_eq::ParametricEqState;
use domain::queue::{LoopMode, PlaybackQueue, QueueItem};
use domain::replaygain::{ReplayGainConfig, ReplayGainMode};
use domain::silence::SilenceTrimmingConfig;
use domain::{PlaybackState, StemChannel};
use dsp_api::{DspCapabilities, DspEngine, DspParams};
use gst::prelude::*;
use gst_base::prelude::BaseTransformExt;
use gstreamer as gst;
use gstreamer_base as gst_base;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tracing::{debug, error, info, warn};

/// Events emitted by the player bus.
#[derive(Debug, Clone, PartialEq)]
pub enum PlayerEvent {
    StateChanged {
        old: PlaybackState,
        new: PlaybackState,
    },
    Eos,
    AdvancePending(QueueItem),
    /// Repeat of a remote track: the host resolves it off the ticker thread, see
    /// [`AudioEngine::finish_replay`].
    ReplayPending(String),
    TrackLooped,
    Error(String),
    Warning(String),
    Buffering(i32),
    Spectrum(Vec<f32>),
    Tag(String),
}

/// Internal state of the audio pipeline.
struct PipelineInner {
    pipeline: gst::Pipeline,
    /// The decoders of the playing track and the one prepared after it (not used for stems).
    deck: Option<deck::Deck>,
    current_uri: Option<String>,
    queue_in: gst::Element,
    _audioconvert_in: gst::Element,
    dsp: crate::dsp_node::AuraluneDsp,
    freeverb: Option<gst::Element>,
    equalizer: gst::Element,
    peq_preamp: gst::Element,
    peq_equalizer: gst::Element,
    /// Dedicated low-shelf stage for Bass Boost (independent of the graphic EQ and the PEQ).
    bass_boost: gst::Element,
    compressor: gst::Element,
    compressor_makeup: gst::Element,
    _saturator: gst::Element,
    saturator_config: Arc<AtomicCell<SaturatorConfig>>,
    bs2b: Option<gst::Element>,
    /// Desired bs2b passthrough, read by `probes::install_crossfeed_passthrough_guard`.
    crossfeed_bypass: Arc<AtomicBool>,
    rgvolume: gst::Element,
    rgvolume_child: Option<gst_base::BaseTransform>,
    rglimiter: gst::Element,
    spectrum: gst::Element,
    volume: gst::Element,
    queue_sink: gst::Element,
    sink: gst::Element,
    audio_buffer_ms: u64,
    dsp_block_size: usize,
    state: PlaybackState,
    cached_duration: Option<Duration>,
    dsp_params: DspParams,
    cached_capabilities: DspCapabilities,
    last_active_dsp: Option<DspParams>,
    equalizer_state: EqualizerState,
    eq_preamp_db: f64,
    /// Bass Boost low-shelf gain in dB (0 = off); independent of `equalizer_state`.
    bass_boost_db: f64,
    /// User preamp (dB), always applied regardless of the equalisers.
    user_preamp_db: f64,
    parametric_eq_state: ParametricEqState,
    dynamics_state: DynamicsState,
    replaygain_config: ReplayGainConfig,
    /// Track gain and peak of the loaded source when known out of band (see
    /// [`ResolvedSourceUri::replaygain_track_gain_db`]); `None` for ordinary files.
    source_track_gain: Option<(f64, Option<f64>)>,
    crossfeed_config: CrossfeedConfig,
    silence_trimming_config: SilenceTrimmingConfig,
    reverb_enabled: bool,
    reverb_room_size: f64,
    reverb_damping: f64,
    reverb_width: f64,
    reverb_level: f64,
    base_media_pos: Duration,
    base_sink_pts: Duration,
    /// Deferred seek target stored while the pipeline was `State::Null` (or unprerolled),
    /// applied silently in `State::Paused` before transitioning to `Playing`.
    pending_seek: Option<Duration>,
    /// True while volume is held at `0.0` waiting for `MessageView::AsyncDone` to finish `pending_seek`.
    deferred_seek_muted: bool,
    deferred_seek_started_at: Option<Instant>,
    seek_seq: u64,
    source_gen: u64,
    _stereo_widener: gst::Element,
    stereo_widener_config: Arc<AtomicCell<domain::dynamics::StereoWidenerConfig>>,
    crossfade_duration_ms: u64,
    stem_mixer_elements: Option<StemMixerHandles>,
    stem_mixer_state: StemMixerState,
    original_track_uri: Option<String>,
    active_stem_project_id: Option<i64>,
}

struct StemMixerHandles {
    audiomixer: gst::Element,
    stem_volumes: std::collections::HashMap<String, gst::Element>,
    stem_elements: Vec<gst::Element>,
}

impl PipelineInner {
    /// The element `freeverb` is linked after: the output queue, so reverb (like the other
    /// steady effects downstream) is applied in the sink-paced thread and heard sooner.
    fn reverb_upstream(&self) -> &gst::Element {
        &self.queue_sink
    }

    /// Pushes the stored graphic EQ gains to the filter, or flat gains while the EQ is off,
    /// so a disabled equaliser never colours the sound.
    fn apply_equalizer_bands(&self) {
        for i in 0..10 {
            let val = if self.equalizer_state.enabled {
                self.equalizer_state.bands[i]
            } else {
                0.0
            };
            self.equalizer.set_property(&format!("band{i}"), val);
        }
    }

    fn update_preamp_volume(&self) {
        let total_db = domain::equalizer::combined_preamp_db(
            self.user_preamp_db,
            self.equalizer_state.enabled,
            self.eq_preamp_db,
            self.parametric_eq_state.enabled,
            self.parametric_eq_state.preamp_db,
        );
        let linear = 10.0f64.powf(total_db / 20.0);
        self.peq_preamp.set_property("volume", linear);
    }

    /// Whether the limiter should run, from the user switch and the ReplayGain settings.
    fn effective_limiter_enabled(&self) -> bool {
        domain::replaygain::effective_limiter_enabled(
            self.dynamics_state.limiter.enabled,
            self.replaygain_config.mode,
            self.replaygain_config.prevent_clipping,
        )
    }

    /// Sets `rgvolume`'s gain properties for an active ReplayGain mode: the user's preamps, plus
    /// the loaded source's own gain when it is known but not tagged in the stream.
    fn apply_rgvolume_gain(&self) {
        let params = match self.source_track_gain {
            Some((gain_db, peak)) => self
                .replaygain_config
                .rgvolume_params_for_known_gain(gain_db, peak),
            None => self.replaygain_config.rgvolume_params(),
        };
        self.rgvolume.set_property("pre-amp", params.pre_amp_db);
        self.rgvolume
            .set_property("fallback-gain", params.fallback_gain_db);
        // Raised headroom lets untagged boosts through; rglimiter guards the peaks.
        self.rgvolume.set_property("headroom", params.headroom_db);
    }

    /// The only writer of `rglimiter.enabled`: every limiter or ReplayGain change goes through here,
    /// so the order of those changes no longer decides the result.
    fn apply_limiter_state(&self) {
        self.rglimiter
            .set_property("enabled", self.effective_limiter_enabled());
    }
}

/// A callback run before every manual move to the next track.
pub type BeforeNextHook = Box<dyn Fn(&AudioEngine) + Send + Sync>;

/// Resolved playable URI plus HTTP User-Agent/headers forwarded to GStreamer `souphttpsrc`.
#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedSourceUri {
    pub uri: String,
    pub user_agent: Option<String>,
    pub headers: Vec<(String, String)>,
    /// ReplayGain 2.0 track gain (dB) measured outside the stream, for sources that carry no gain
    /// tags (cached provider downloads). Applied as if the stream were tagged with it.
    pub replaygain_track_gain_db: Option<f64>,
    /// Track peak to go with [`Self::replaygain_track_gain_db`] (1.0 = 0 dBFS).
    pub replaygain_track_peak: Option<f64>,
}

impl ResolvedSourceUri {
    pub fn from_uri(uri: impl Into<String>) -> Self {
        Self {
            uri: uri.into(),
            user_agent: None,
            headers: Vec::new(),
            replaygain_track_gain_db: None,
            replaygain_track_peak: None,
        }
    }
}

/// Host callback resolving logical `auralune-provider://` URIs into playable HTTP(S) stream URIs + headers.
pub type StreamUriResolver =
    Box<dyn Fn(&str) -> Result<ResolvedSourceUri, AudioEngineError> + Send + Sync>;

/// Marks a manual track switch in progress; see [`AudioEngine::begin_manual_switch`].
pub(crate) struct ManualSwitchGuard {
    counter: Arc<AtomicU32>,
}

impl Drop for ManualSwitchGuard {
    fn drop(&mut self) {
        self.counter.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Thread-safe audio pipeline controller.
#[derive(Clone)]
pub struct AudioEngine {
    inner: Arc<Mutex<PipelineInner>>,
    queue: Arc<Mutex<PlaybackQueue>>,
    stop_after_current: Arc<AtomicBool>,
    /// Host callback run by `play_next` before it moves, see [`AudioEngine::set_before_next_hook`].
    before_next_hook: Arc<OnceLock<BeforeNextHook>>,
    /// Host callback resolving `auralune-provider://` logical URIs before loading into GStreamer.
    stream_uri_resolver: Arc<OnceLock<StreamUriResolver>>,
    fade_generation: Arc<AtomicU64>,
    /// Generation owning the currently active equal-power fade-in (0 when idle).
    fading_in_gen: Arc<AtomicU64>,
    /// Lock-free mirror of `PipelineInner.source_gen`, incremented on teardown/stop.
    source_gen: Arc<AtomicU64>,
    /// Bumped on every `load_uri` call so superseded async provider resolutions never overwrite a newer track switch.
    load_generation: Arc<AtomicU64>,
    /// Generation of the latest in-flight track/stream load (0 when idle), so superseded loads don't pin `is_loading`.
    loading_gen: Arc<AtomicU64>,
    /// Bumped on every DSP parameter change; the debounced flush resync runs only for the latest.
    dsp_resync_gen: Arc<AtomicU64>,
    /// When true, `advance_after_eos` delegates uncached/remote `auralune-provider://` loads via `PlayerEvent::AdvancePending`.
    defer_remote_eos: Arc<AtomicBool>,
    /// Number of manual Next/Previous switches in progress; the end-of-track handler stands aside
    /// while it is not zero, so one track change never moves the queue twice.
    manual_switches: Arc<AtomicU32>,
    volume_element: gst::Element,
    atomic_volume: Arc<AtomicU64>,
    /// Persistent fader worker handle (exits cleanly when the last engine clone drops).
    volume_fader: Option<fades::VolumeFader>,
    /// Fast lock-free mirror of `silence_trimming_config.enabled` checked on every ticker frame.
    silence_trimming_enabled: Arc<AtomicBool>,
    /// Latched by the clip probes (`probes::install_clip_probes`) when a sample exceeds 0 dBFS.
    clip_latched: Arc<AtomicBool>,
    /// Output device picked by the user (`None` = system default), see `output.rs`.
    preferred_output: Arc<Mutex<Option<String>>>,
    /// Serialises source teardown/load transitions without holding `inner` across GStreamer waits.
    source_lock: Arc<Mutex<()>>,
    /// Serialises control-plane reverb graph relink operations outside `inner`.
    reverb_switch_lock: Arc<Mutex<()>>,
    /// Latest desired reverb link state read by a deferred `IDLE` probe when paused.
    reverb_target: Arc<AtomicBool>,
    /// Prevents stacking multiple deferred `IDLE` probes if `reverb` toggles while paused.
    reverb_probe_pending: Arc<AtomicBool>,
    /// Spectrum frames held until the sink plays their audio (`bus::release_heard_spectrum`).
    /// Touched only by the playback ticker and `stop`, never by a streaming thread.
    spectrum_sync: Arc<Mutex<crate::spectrum_sync::SpectrumSync<gst::Message>>>,
}

/// Releases the GStreamer resources safely when the pipeline controller is dropped.
impl Drop for PipelineInner {
    fn drop(&mut self) {
        let _ = self.pipeline.set_state(gst::State::Null);
    }
}
