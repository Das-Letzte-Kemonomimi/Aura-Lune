//! Builds the GStreamer pipeline graph (`AudioEngine::new`): elements, effect probes and links.

use super::*;
use crate::elements::{link_chain, make_f32_filter, make_with, pad};
use gst::element_factory::ElementBuilder;

/// The elements of the player and the settings their probes read. Built once; what changes is in
/// `PipelineInner`.
pub(super) struct Graph {
    pub(super) pipeline: gst::Pipeline,
    /// Where the decoders or the stem mixer are linked in.
    pub(super) queue_in_pad: gst::Pad,
    pub(super) dsp: crate::dsp_node::AuraluneDsp,
    /// The output queue, which `freeverb` is linked after, so reverb (like the other steady effects
    /// downstream) is applied in the sink-paced thread and heard sooner.
    pub(super) queue_sink: gst::Element,
    pub(super) freeverb: Option<gst::Element>,
    pub(super) equalizer: gst::Element,
    pub(super) peq_preamp: gst::Element,
    pub(super) peq_equalizer: gst::Element,
    /// Dedicated low-shelf stage for Bass Boost (independent of the graphic EQ and the PEQ).
    pub(super) bass_boost: gst::Element,
    pub(super) compressor: gst::Element,
    pub(super) compressor_makeup: gst::Element,
    pub(super) saturator_config: probes::SaturatorControl,
    pub(super) stereo_widener_config: probes::WidenerControl,
    pub(super) bs2b: Option<gst::Element>,
    /// Desired bs2b passthrough, read by `probes::install_crossfeed_passthrough_guard`.
    pub(super) crossfeed_bypass: Arc<AtomicBool>,
    pub(super) rglimiter: gst::Element,
    /// Depth the output is dithered at right now, 0 for none, see `probes::install_dither`.
    pub(super) dither_bits: Arc<AtomicU32>,
    /// Applies the fades, and the user's volume too unless `stream_volume` does.
    pub(super) volume: gst::Element,
    pub(super) sink: gst::Element,
    /// The sink, when it applies the user's volume after its own buffer (see `sink::stream_volume`).
    pub(super) stream_volume: Option<gst::Element>,
}

/// An element the player can do without.
fn make_optional<'a>(
    factory: &'static str,
    configure: impl FnOnce(ElementBuilder<'a>) -> ElementBuilder<'a>,
) -> Option<gst::Element> {
    make_with(factory, configure)
        .inspect_err(|e| warn!("{e} (gst-plugins-bad)"))
        .ok()
}

fn init_gstreamer() -> Result<(), AudioEngineError> {
    static GST_INIT_ONCE: std::sync::Once = std::sync::Once::new();
    GST_INIT_ONCE.call_once(|| {
        let _ = gst::init();
        let _ = gst::ElementFactory::make("equalizer-10bands").build();
        let _ = gst::ElementFactory::make("equalizer-nbands").build();
    });
    gst::init()?;
    let _ = crate::dsp_node::register_dsp_element();
    Ok(())
}

impl AudioEngine {
    /// Initialises GStreamer and builds the player pipeline on the system audio output.
    pub fn new() -> Result<Self, AudioEngineError> {
        init_gstreamer()?;
        Self::with_sink(sink::build_audio_sink()?)
    }

    /// Builds the player pipeline around a given output element, so tests can capture the audio.
    pub fn with_sink(sink: gst::Element) -> Result<Self, AudioEngineError> {
        init_gstreamer()?;

        let pipeline = gst::Pipeline::with_name("auralune-audio-pipeline");

        // Audio input buffer (decouples decoding from the DSP)
        let queue_in = make_with("queue", |queue| {
            queue
                .name("queue_in")
                .property("max-size-time", 500_000_000u64)
                .property("max-size-buffers", 0u32)
                .property("max-size-bytes", 0u32)
        })?;
        let audioconvert_in = make_with("audioconvert", |e| e.name("audioconvert_in"))?;
        let audioresample = make_with("audioresample", |e| e.name("audioresample"))?;
        // Force F32LE for the DSP processors
        let capsfilter_dsp = make_f32_filter()?;
        // Dedicated DSP element (Bypass / Rubber Band / SoundTouch)
        let dsp = crate::dsp_node::AuraluneDsp::new(Some("auralune_dsp"));

        // Audio output queue: 600 ms without an artificial min-threshold (0 = off),
        // which removes micro-dropouts and timing stalls before the output sink.
        let queue_sink = make_with("queue", |queue| {
            queue
                .name("queue_sink")
                .property("max-size-time", 600_000_000u64)
                .property("min-threshold-time", 0u64)
                .property("max-size-buffers", 0u32)
                .property("max-size-bytes", 0u32)
        })?;
        let freeverb = make_optional("freeverb", |reverb| {
            reverb
                .name("freeverb")
                .property("level", 0.0f32)
                .property("room-size", 0.5f32)
                .property("damping", 0.2f32)
                .property("width", 1.0f32)
        });

        let equalizer = make_with("equalizer-10bands", |e| e.name("equalizer_10bands"))?;
        let peq_preamp = make_with("volume", |e| {
            e.name("peq_preamp").property("volume", 1.0f64)
        })?;
        let peq_equalizer = make_with("equalizer-nbands", |e| {
            e.name("peq_equalizer").property("num-bands", 1u32)
        })?;
        // Bass boost: its own 1-band low shelf, separate from the graphic EQ and the PEQ so that
        // toggling it never touches the user's EQ settings.
        let bass_boost = make_with("equalizer-nbands", |e| {
            e.name("bass_boost").property("num-bands", 1u32)
        })?;
        let compressor = make_with("audiodynamic", |e| {
            e.name("compressor_dynamics")
                .property_from_str("mode", "compressor")
                .property_from_str("characteristics", "soft-knee")
                .property("ratio", 3.0f32)
                .property("threshold", 0.125f32)
        })?;
        // Off by default (bit-perfect bypass)
        for effect in [&equalizer, &peq_equalizer, &bass_boost, &compressor] {
            set_passthrough(effect, true);
        }
        let compressor_makeup = make_with("volume", |e| {
            e.name("compressor_makeup").property("volume", 1.0f64)
        })?;
        let (saturator, saturator_config) = probes::build_saturator()?;
        let (stereo_widener, stereo_widener_config) = probes::build_stereo_widener()?;

        // Crossfeed bypass wanted by the user (off by default), re-applied after every caps negotiation.
        let crossfeed_bypass = Arc::new(AtomicBool::new(true));
        let bs2b = make_optional("bs2b", |e| {
            e.name("bs2b_crossfeed")
                .property("fcut", 700i32)
                .property("feed", 45i32)
        });
        if let Some(bs2b) = &bs2b {
            set_passthrough(bs2b, true);
            probes::install_crossfeed_passthrough_guard(bs2b, Arc::clone(&crossfeed_bypass))?;
        }

        let rglimiter = make_with("rglimiter", |e| {
            e.name("rglimiter").property("enabled", false)
        })?;
        let clip_latched = probes::install_clip_probes(&stereo_widener, &rglimiter)?;
        let audioconvert_sink = make_with("audioconvert", |e| e.name("audioconvert_sink"))?;
        let dither_bits = probes::install_dither(&audioconvert_sink)?;
        let audioresample_sink = make_with("audioresample", |e| e.name("audioresample_sink"))?;
        let volume = make_with("volume", |e| e.name("volume"))?;
        probes::install_gap_filler(&volume)?;

        // The output queue sits right after `auralune_dsp`: its slack (600 ms by default,
        // raised from 80 ms in v1.0.4 against stuttering) absorbs the bursty Rubber Band /
        // SoundTouch output and decoder jitter. Everything after it runs in the queue's
        // streaming thread, which the sink paces, so changes to the steady effects below
        // (EQ, PEQ, dynamics, widener, crossfeed, limiter, reverb) and the
        // analyser lead the listener only by the sink ring buffer, not by queue +
        // ring buffer. Pitch / tempo / rate stay before the queue: they are what it protects.
        //
        // ReplayGain is applied earlier, per track (`track_gain.rs`).
        //
        // Placing volume right before the sink means a change skips the queue, but not the sink's
        // own buffer. Where the sink can apply the user's volume itself, the slider skips both.
        let chain: Vec<&gst::Element> = [
            &queue_in,
            &audioconvert_in,
            &audioresample,
            &capsfilter_dsp,
            dsp.upcast_ref(),
            &queue_sink,
            &equalizer,
            &peq_preamp,
            &peq_equalizer,
            &bass_boost,
            &compressor,
            &compressor_makeup,
            &saturator,
            &stereo_widener,
        ]
        .into_iter()
        .chain(&bs2b)
        .chain([
            &rglimiter,
            &audioconvert_sink,
            &audioresample_sink,
            &volume,
            &sink,
        ])
        .collect();
        pipeline.add_many(&chain)?;
        link_chain(chain, "the player pipeline")?;
        // freeverb is linked on demand between queue_sink and equalizer via an IDLE pad probe, see
        // `reverb::relink_reverb`.
        if let Some(freeverb) = &freeverb {
            pipeline.add(freeverb)?;
            Self::park_reverb(freeverb);
        }

        let analyser = Analyser::spawn(&pad(&rglimiter, "src")?, &pipeline);

        let graph = Arc::new(Graph {
            pipeline,
            queue_in_pad: pad(&queue_in, "sink")?,
            dsp,
            queue_sink,
            freeverb,
            equalizer,
            peq_preamp,
            peq_equalizer,
            bass_boost,
            compressor,
            compressor_makeup,
            saturator_config,
            stereo_widener_config,
            bs2b,
            crossfeed_bypass,
            rglimiter,
            dither_bits,
            volume,
            stream_volume: sink::stream_volume(&sink),
            sink,
        });
        let inner = PipelineInner {
            graph: Arc::clone(&graph),
            transport: TransportState {
                crossfade_duration_ms: 1500,
                ..Default::default()
            },
            effects: EffectsState::default(),
            source: SourceState::default(),
            dsp_params: DspParams::default(),
            last_active_dsp: None,
        };
        // Sync rglimiter with the default limiter and ReplayGain settings.
        inner.apply_limiter_state();

        let fade_generation: Arc<AtomicU64> = Arc::default();
        let (ramp_generation, ramped) = match &graph.stream_volume {
            Some(stream) => (Arc::default(), stream),
            None => (Arc::clone(&fade_generation), &graph.volume),
        };
        let volume_fader =
            volume_fader::VolumeFader::spawn(ramped.clone(), Arc::clone(&ramp_generation));
        Ok(Self {
            graph,
            inner: Arc::new(Mutex::new(inner)),
            queue: Arc::new(Mutex::new(PlaybackQueue::new())),
            stop_after_current: Arc::default(),
            before_next_hook: Arc::default(),
            stream_uri_resolver: Arc::default(),
            fade_generation,
            fading_in_gen: Arc::default(),
            source_gen: Arc::default(),
            load_generation: Arc::default(),
            loading_gen: Arc::default(),
            dsp_change_lock: Arc::default(),
            dsp_resync: Arc::new(Debouncer::new("auralune-dsp-resync")),
            defer_eos: Arc::default(),
            eos_pending: Arc::default(),
            holds: Arc::default(),
            manual_switches: Arc::default(),
            ramp_generation,
            atomic_volume: Arc::new(AtomicU64::new(1.0f64.to_bits())),
            volume_fader,
            clip_latched,
            preferred_output: Arc::default(),
            source_lock: Arc::default(),
            reverb_switch_lock: Arc::default(),
            reverb_target: Arc::default(),
            reverb_probe_pending: Arc::default(),
            reverb_park_pending: Arc::default(),
            analyser: Arc::new(analyser),
        })
    }
}
