//! The main GStreamer player pipeline with a dynamic DSP processor.
//!
//! `AudioEngine` is defined here (shared state, event types, helpers);
//! its methods are grouped by theme in submodules (separate `impl AudioEngine` blocks):
//! `graph`, `source`, `transport`, `fades`, `dsp`, `bus`, `queue_ops`, `equalizer`, `effects`,
//! `output`, `gapless`, `crossfade`.
//!
//! Lock order: `inner` may be held while taking `queue`, never the reverse.

mod bus;
mod crossfade;
mod deck;
mod dsp;
mod effects;
mod end_fade;
mod envelope;
mod equalizer;
mod fades;
mod gapless;
mod graph;
mod output;
mod probes;
mod queue_ops;
mod reverb;
mod seek;
mod sink;
mod snapshot;
mod sound_profile;
mod source;
mod stems;
mod track_gain;
mod track_source;
mod track_switch;
mod transport;
mod volume_fader;

pub use snapshot::EngineStatusSnapshot;

use crate::analyser::Analyser;
use crate::debounce::Debouncer;
use crate::error::AudioEngineError;
use crate::sync::LockExt;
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

/// What was playing when a track ended, so that [`AudioEngine::finish_eos`] can tell whether the
/// listener has loaded, switched or seeked since.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EosTicket {
    load_generation: u64,
    source_gen: u64,
    seek_seq: u64,
}

/// Events emitted by the player bus.
#[derive(Debug, Clone, PartialEq)]
pub enum PlayerEvent {
    StateChanged {
        old: PlaybackState,
        new: PlaybackState,
    },
    Eos,
    /// A track ended and nothing has changed yet: the host calls [`AudioEngine::finish_eos`] off
    /// the ticker thread, because loading the next track can take a while.
    EosPending(EosTicket),
    /// The next track is remote: the host resolves it off the ticker thread, see
    /// [`AudioEngine::finish_eos_advance`].
    AdvancePending(QueueItem),
    /// Repeat of a remote track: the host resolves it off the ticker thread, see
    /// [`AudioEngine::finish_replay`].
    ReplayPending(String),
    TrackLooped,
    Error(String),
    Warning(String),
    Buffering(i32),
    Tag(String),
}

/// Where playback is: its state, its position and a seek in progress.
struct TransportState {
    state: PlaybackState,
    cached_duration: Option<Duration>,
    base_media_pos: Duration,
    base_sink_pts: Duration,
    /// Deferred seek target stored while the pipeline was `State::Null` (or unprerolled),
    /// applied silently in `State::Paused` before transitioning to `Playing`.
    pending_seek: Option<Duration>,
    /// True while volume is held at `0.0` waiting for `MessageView::AsyncDone` to finish `pending_seek`.
    deferred_seek_muted: bool,
    deferred_seek_started_at: Option<Instant>,
    /// The end-of-track fade has lowered the volume, see `end_fade.rs`.
    end_fading: bool,
    /// Stream `concat` switched to while a track change was under way, see `complete_handover`.
    deferred_handover: Option<gst::GroupId>,
    /// `source_gen` and `seek_seq` of a track that ended while a track change was under way, see
    /// `retry_deferred_eos`.
    deferred_eos: Option<(u64, u64)>,
    seek_seq: u64,
    source_gen: u64,
    crossfade_duration_ms: u64,
}

/// The sound settings as the listener chose them; the elements follow.
struct EffectsState {
    equalizer_state: EqualizerState,
    eq_preamp_db: f64,
    /// Bass Boost low-shelf gain in dB (0 = off); independent of `equalizer_state`.
    bass_boost_db: f64,
    /// User preamp (dB), always applied regardless of the equalisers.
    user_preamp_db: f64,
    parametric_eq_state: ParametricEqState,
    dynamics_state: DynamicsState,
    replaygain_config: ReplayGainConfig,
    /// Whether ReplayGain uses Album Gain right now.
    replaygain_album_mode: bool,
    crossfeed_config: CrossfeedConfig,
    silence_trimming_config: SilenceTrimmingConfig,
    reverb_enabled: bool,
    reverb_room_size: f64,
    reverb_damping: f64,
    reverb_width: f64,
    reverb_level: f64,
}

/// What is loaded: a track with its decoders, or the stems of one.
#[derive(Default)]
struct SourceState {
    /// The decoders of the playing track and its neighbour at a track change (not used for stems).
    deck: Option<deck::Deck>,
    current_uri: Option<String>,
    /// URI of the track a section of which is being looped (A-B), see `set_section_loop`.
    looped_section_uri: Option<String>,
    stem_mixer_elements: Option<StemMixerHandles>,
    stem_mixer_state: StemMixerState,
    original_track_uri: Option<String>,
    active_stem_project_id: Option<i64>,
}

/// Internal state of the audio pipeline.
struct PipelineInner {
    transport: TransportState,
    effects: EffectsState,
    source: SourceState,
    pipeline: gst::Pipeline,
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
    saturator_config: probes::SaturatorControl,
    bs2b: Option<gst::Element>,
    /// Desired bs2b passthrough, read by `probes::install_crossfeed_passthrough_guard`.
    crossfeed_bypass: Arc<AtomicBool>,
    rglimiter: gst::Element,
    volume: gst::Element,
    queue_sink: gst::Element,
    sink: gst::Element,
    audio_buffer_ms: u64,
    dsp_block_size: usize,
    dsp_params: DspParams,
    cached_capabilities: DspCapabilities,
    last_active_dsp: Option<DspParams>,
    _stereo_widener: gst::Element,
    stereo_widener_config: probes::WidenerControl,
    /// Depth the output is dithered at right now, 0 for none, see `probes::install_dither`.
    dither_bits: Arc<AtomicU32>,
}

struct StemMixerHandles {
    audiomixer: gst::Element,
    /// ReplayGain for the mixed stems.
    gain: track_gain::TrackGain,
    stem_volumes: std::collections::HashMap<String, gst::Element>,
    stem_elements: Vec<gst::Element>,
    /// The channels and master volume of a Stem Project as they are heard now.
    project_mix: Option<(Vec<StemChannel>, f32)>,
}

impl StemMixerHandles {
    /// Stops the mixer and takes all of it, however much is there yet, out of the pipeline.
    fn remove(&self, pipeline: &gst::Pipeline) {
        let ends = [&self.audiomixer, self.gain.element()];
        let _ = self.audiomixer.set_state(gst::State::Null);
        for element in self.stem_elements.iter().chain(ends) {
            let _ = element.set_state(gst::State::Null);
            let _ = pipeline.remove(element);
        }
    }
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
            let val = if self.effects.equalizer_state.enabled {
                self.effects.equalizer_state.bands[i]
            } else {
                0.0
            };
            self.equalizer.set_property(&format!("band{i}"), val);
        }
    }

    fn update_preamp_volume(&self) {
        let total_db = domain::equalizer::combined_preamp_db(
            self.effects.user_preamp_db,
            self.effects.equalizer_state.enabled,
            self.effects.eq_preamp_db,
            self.effects.parametric_eq_state.enabled,
            self.effects.parametric_eq_state.preamp_db,
        );
        let linear = 10.0f64.powf(total_db / 20.0);
        self.peq_preamp.set_property("volume", linear);
    }

    /// Whether the limiter should run, from the user switch and the ReplayGain settings.
    fn effective_limiter_enabled(&self) -> bool {
        domain::replaygain::effective_limiter_enabled(
            self.effects.dynamics_state.limiter.enabled,
            self.effects.replaygain_config.mode,
            self.effects.replaygain_config.prevent_clipping,
        )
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
    /// Sent only to `uri` itself: with any of these set, the source follows no redirects.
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
    /// Serialises DSP parameter and engine changes, which prepare processors without holding
    /// `inner`. Taken before `inner`, never while holding it.
    dsp_change_lock: Arc<Mutex<()>>,
    /// Runs the flush resync once a burst of DSP parameter changes is over.
    dsp_resync: Arc<Debouncer>,
    /// The end of a track is handed to the host instead of handled in `poll_events`, see
    /// [`AudioEngine::set_defer_eos`].
    defer_eos: Arc<AtomicBool>,
    /// A `PlayerEvent::EosPending` is out and `finish_eos` has not taken it yet.
    eos_pending: Arc<AtomicBool>,
    /// Pauses and stops, which win over an automatic change of track that is still loading.
    holds: Arc<transport::Holds>,
    /// Number of manual Next/Previous switches in progress; the end-of-track handler stands aside
    /// while it is not zero, so one track change never moves the queue twice.
    manual_switches: Arc<AtomicU32>,
    /// Applies the fades, and the user's volume too unless `stream_volume` does.
    volume_element: gst::Element,
    /// The sink, when it applies the user's volume after its own buffer (see `sink::stream_volume`).
    stream_volume: Option<gst::Element>,
    /// Generation of the user's volume ramp. The same counter as `fade_generation` unless
    /// `stream_volume` is set.
    ramp_generation: Arc<AtomicU64>,
    atomic_volume: Arc<AtomicU64>,
    /// Persistent fader worker handle (exits cleanly when the last engine clone drops).
    volume_fader: Option<volume_fader::VolumeFader>,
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
    /// Set by a deferred `IDLE` probe when it unlinks `freeverb` after `relink_reverb` timed out;
    /// `poll_events` parks `freeverb` on the control plane.
    reverb_park_pending: Arc<AtomicBool>,
    /// Measures the audio being heard for the visualizers and level meters.
    analyser: Arc<Analyser>,
}

/// Releases the GStreamer resources safely when the pipeline controller is dropped.
impl Drop for PipelineInner {
    fn drop(&mut self) {
        let _ = self.pipeline.set_state(gst::State::Null);
        if let Some(deck) = self.source.deck.take() {
            deck.remove(&self.pipeline);
        }
    }
}
