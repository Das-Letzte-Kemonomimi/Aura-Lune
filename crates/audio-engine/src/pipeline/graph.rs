//! Builds the GStreamer pipeline graph (`AudioEngine::new`): elements, effect probes and links.

use super::*;

fn set_passthrough(elem: &gst::Element) {
    if let Ok(transform) = elem.clone().dynamic_cast::<gst_base::BaseTransform>() {
        transform.set_passthrough(true);
    }
}

fn make_element(factory: &'static str, name: &str) -> Result<gst::Element, AudioEngineError> {
    gst::ElementFactory::make(factory)
        .name(name)
        .build()
        .map_err(|_| AudioEngineError::MissingElement(factory))
}

fn link_pair(from: &gst::Element, to: &gst::Element, label: &str) -> Result<(), AudioEngineError> {
    from.link(to)
        .map_err(|_| AudioEngineError::ElementLink(format!("Failed to link {label}")))
}

/// Builds the preferred audio output sink:
/// 1. `pulsesink` (pipewire-pulse / PulseAudio) with 200 ms buffer / 10 ms latency for click-free USB DAC playback.
/// 2. `pipewiresink` (native PipeWire fallback).
/// 3. `autoaudiosink` (generic fallback).
fn build_audio_sink() -> Result<gst::Element, AudioEngineError> {
    if let Ok(pulse) = gst::ElementFactory::make("pulsesink")
        .name("sink")
        .property("client-name", "Auralune")
        .property("buffer-time", 200_000i64)
        .property("latency-time", 10_000i64)
        .property("provide-clock", true)
        .build()
    {
        // Without `restore-target`, WirePlumber reuses the last chosen device even when the
        // app asks for the system default.
        let stream_props = gst::Structure::builder("application-properties")
            .field("media.role", "music")
            .field("state.restore-target", "false")
            .build();
        pulse.set_property("stream-properties", &stream_props);
        info!(
            "Initialised the PulseAudio / PipeWire-Pulse output (200ms buffer-time, 10ms latency)"
        );
        return Ok(pulse);
    }

    let pw_stream_props = gst::Structure::builder("pipewire-stream-properties")
        .field("media.type", "Audio")
        .field("media.category", "Playback")
        .field("media.role", "Music")
        .field("node.name", "Auralune")
        .field("node.description", "Auralune Music Player")
        .field("application.name", "Auralune")
        .field("state.restore-target", "false")
        .build();

    if let Ok(pw_sink) = gst::ElementFactory::make("pipewiresink")
        .name("sink")
        .property("stream-properties", &pw_stream_props)
        .build()
    {
        info!("Initialised the PipeWire output (role: Music)");
        return Ok(pw_sink);
    }

    warn!("Neither pulsesink nor pipewiresink is available; falling back to autoaudiosink");
    make_element("autoaudiosink", "sink")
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
        Self::with_sink(build_audio_sink()?)
    }

    /// Builds the player pipeline around a given output element, so tests can capture the audio.
    pub fn with_sink(sink: gst::Element) -> Result<Self, AudioEngineError> {
        init_gstreamer()?;

        let pipeline = gst::Pipeline::with_name("auralune-audio-pipeline");

        // Audio input buffer (decouples decoding from the DSP)
        let queue_in = gst::ElementFactory::make("queue")
            .name("queue_in")
            .property("max-size-time", 500_000_000u64)
            .property("max-size-buffers", 0u32)
            .property("max-size-bytes", 0u32)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("queue"))?;
        let audioconvert_in = make_element("audioconvert", "audioconvert_in")?;
        let audioresample = make_element("audioresample", "audioresample")?;

        // Force F32LE for the DSP processors
        let capsfilter_dsp = gst::ElementFactory::make("capsfilter")
            .name("capsfilter_dsp")
            .property(
                "caps",
                gst::Caps::builder("audio/x-raw")
                    .field("format", "F32LE")
                    .field("layout", "interleaved")
                    .build(),
            )
            .build()
            .map_err(|_| AudioEngineError::MissingElement("capsfilter"))?;

        // Dedicated DSP element (Bypass / Rubber Band / SoundTouch)
        let dsp = crate::dsp_node::AuraluneDsp::new(Some("auralune_dsp"));

        // Off by default (bit-perfect bypass)
        let equalizer = make_element("equalizer-10bands", "equalizer_10bands")?;
        set_passthrough(&equalizer);

        let peq_preamp = gst::ElementFactory::make("volume")
            .name("peq_preamp")
            .property("volume", 1.0f64)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("volume"))?;
        let peq_equalizer = gst::ElementFactory::make("equalizer-nbands")
            .name("peq_equalizer")
            .property("num-bands", 1u32)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("equalizer-nbands"))?;
        set_passthrough(&peq_equalizer);

        // Bass boost: its own 1-band low shelf, separate from the graphic EQ and the PEQ so that
        // toggling it never touches the user's EQ settings. Passthrough until a boost is set.
        let bass_boost = gst::ElementFactory::make("equalizer-nbands")
            .name("bass_boost")
            .property("num-bands", 1u32)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("equalizer-nbands"))?;
        set_passthrough(&bass_boost);

        // Dynamics Studio modules: compressor, makeup gain, saturator, stereo widener.
        let compressor = match gst::ElementFactory::make("audiodynamic")
            .name("compressor_dynamics")
            .property_from_str("mode", "compressor")
            .property_from_str("characteristics", "soft-knee")
            .property("ratio", 3.0f32)
            .property("threshold", 0.125f32)
            .build()
        {
            Ok(c) => {
                set_passthrough(&c);
                c
            }
            Err(e) => {
                warn!("audiodynamic element missing (gst-plugins-good): {:?}", e);
                return Err(AudioEngineError::MissingElement("audiodynamic"));
            }
        };
        let compressor_makeup = gst::ElementFactory::make("volume")
            .name("compressor_makeup")
            .property("volume", 1.0f64)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("volume"))?;

        let (saturator, saturator_config) = probes::build_saturator()?;
        let (stereo_widener, stereo_widener_config) = probes::build_stereo_widener()?;

        let spectrum = gst::ElementFactory::make("spectrum")
            .name("spectrum_analyzer")
            .property("bands", crate::spectrum::ANALYSER_BANDS)
            .property("threshold", -75i32)
            .property(
                "interval",
                crate::spectrum::SPECTRUM_INTERVAL.as_nanos() as u64,
            )
            .property("message-magnitude", true)
            .property("post-messages", true)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("spectrum"))?;

        let volume = make_element("volume", "volume")?;

        // Audio output queue: 600 ms without an artificial min-threshold (0 = off),
        // which removes micro-dropouts and timing stalls before the output sink.
        let queue_sink = gst::ElementFactory::make("queue")
            .name("queue_sink")
            .property("max-size-time", 600_000_000u64)
            .property("min-threshold-time", 0u64)
            .property("max-size-buffers", 0u32)
            .property("max-size-bytes", 0u32)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("queue"))?;

        let audioresample_sink = make_element("audioresample", "audioresample_sink")?;

        let freeverb = match gst::ElementFactory::make("freeverb")
            .name("freeverb")
            .property("level", 0.0f32)
            .property("room-size", 0.5f32)
            .property("damping", 0.2f32)
            .property("width", 1.0f32)
            .build()
        {
            Ok(fv) => Some(fv),
            Err(e) => {
                warn!("freeverb element missing (gst-plugins-bad): {:?}", e);
                None
            }
        };

        pipeline.add_many([
            &queue_in,
            &audioconvert_in,
            &audioresample,
            &capsfilter_dsp,
            dsp.upcast_ref(),
            &queue_sink,
        ])?;
        if let Some(ref fv) = freeverb {
            pipeline.add(fv)?;
        }

        let rgvolume = gst::ElementFactory::make("rgvolume")
            .name("rgvolume")
            .property("album-mode", false)
            .property("pre-amp", 0.0f64)
            .property("fallback-gain", 0.0f64)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("rgvolume"))?;

        let rgvolume_child = rgvolume
            .clone()
            .dynamic_cast::<gst::Bin>()
            .ok()
            .and_then(|bin| bin.by_name("rgvolume-volume"))
            .and_then(|elem| elem.dynamic_cast::<gst_base::BaseTransform>().ok());

        // ReplayGain is off by default, so set passthrough to let the audio stream through unmodified.
        if let Some(ref child) = rgvolume_child {
            child.set_passthrough(true);
        }

        let rglimiter = gst::ElementFactory::make("rglimiter")
            .name("rglimiter")
            .property("enabled", false)
            .build()
            .map_err(|_| AudioEngineError::MissingElement("rglimiter"))?;
        let clip_latched = probes::install_clip_probes(&stereo_widener, &rglimiter);

        let audioconvert_sink = make_element("audioconvert", "audioconvert_sink")?;

        // Crossfeed bypass wanted by the user (off by default), re-applied after every caps negotiation.
        let crossfeed_bypass = Arc::new(AtomicBool::new(true));
        let bs2b = match gst::ElementFactory::make("bs2b")
            .name("bs2b_crossfeed")
            .property("fcut", 700i32)
            .property("feed", 45i32)
            .build()
        {
            Ok(el) => {
                set_passthrough(&el);
                probes::install_crossfeed_passthrough_guard(&el, Arc::clone(&crossfeed_bypass));
                Some(el)
            }
            Err(e) => {
                warn!("bs2b element missing (gst-plugins-bad): {:?}", e);
                None
            }
        };

        pipeline.add_many([
            &equalizer,
            &peq_preamp,
            &peq_equalizer,
            &bass_boost,
            &compressor,
            &compressor_makeup,
            &saturator,
            &stereo_widener,
            &rgvolume,
            &rglimiter,
            &spectrum,
            &volume,
            &audioconvert_sink,
            &audioresample_sink,
            &sink,
        ])?;
        if let Some(ref bs) = bs2b {
            pipeline.add(bs)?;
        }

        // queue_in -> audioconvert_in -> audioresample -> capsfilter_dsp -> dsp
        gst::Element::link_many([
            &queue_in,
            &audioconvert_in,
            &audioresample,
            &capsfilter_dsp,
            dsp.upcast_ref(),
        ])
        .map_err(|_| AudioEngineError::ElementLink("Failed to link the DSP input".into()))?;

        // DSP -> queue_sink -> equalizer on startup (freeverb is linked on demand between
        // queue_sink and equalizer via an IDLE pad probe, see `dsp::relink_reverb`).
        //
        // The output queue sits right after `auralune_dsp`: its slack (600 ms by default,
        // raised from 80 ms in v1.0.4 against stuttering) absorbs the bursty Rubber Band /
        // SoundTouch output and decoder jitter. Everything after it runs in the queue's
        // streaming thread, which the sink paces, so changes to the steady effects below
        // (EQ, PEQ, dynamics, widener, crossfeed, ReplayGain, limiter, reverb) and the
        // spectrum analyser lead the listener only by the sink ring buffer, not by queue +
        // ring buffer. Pitch / tempo / rate stay before the queue: they are what it protects.
        link_pair(
            dsp.upcast_ref::<gst::Element>(),
            &queue_sink,
            "DSP to queue_sink",
        )?;
        link_pair(&queue_sink, &equalizer, "queue_sink to equalizer")?;
        if let Some(ref fv) = freeverb {
            fv.set_locked_state(true);
            let _ = fv.set_state(gst::State::Null);
        }

        gst::Element::link_many([
            &equalizer,
            &peq_preamp,
            &peq_equalizer,
            &bass_boost,
            &compressor,
            &compressor_makeup,
            &saturator,
            &stereo_widener,
        ])
        .map_err(|_| {
            AudioEngineError::ElementLink("Failed to link the EQ and dynamics chain".into())
        })?;

        // stereo_widener -> (bs2b) -> rgvolume
        if let Some(ref bs) = bs2b {
            link_pair(&stereo_widener, bs, "stereo_widener to bs2b")?;
            link_pair(bs, &rgvolume, "bs2b to rgvolume")?;
        } else {
            link_pair(&stereo_widener, &rgvolume, "stereo_widener to rgvolume")?;
        }

        // rgvolume -> rglimiter -> spectrum -> audioconvert_sink -> audioresample_sink -> volume -> sink
        // Placing volume right before the sink means a volume slider change takes effect
        // without waiting for the queue buffer.
        gst::Element::link_many([
            &rgvolume,
            &rglimiter,
            &spectrum,
            &audioconvert_sink,
            &audioresample_sink,
            &volume,
            &sink,
        ])
        .map_err(|_| {
            AudioEngineError::ElementLink(
                "Failed to link the audio output chain to spectrum, volume and sink".into(),
            )
        })?;

        probes::install_replaygain_track_reset(&rgvolume);

        let volume_element = volume.clone();
        let atomic_volume = Arc::new(AtomicU64::new(1.0f64.to_bits()));

        let inner = Arc::new(Mutex::new(PipelineInner {
            pipeline,
            deck: None,
            current_uri: None,
            queue_in,
            _audioconvert_in: audioconvert_in,
            dsp,
            freeverb,
            equalizer,
            peq_preamp,
            peq_equalizer,
            bass_boost,
            compressor,
            compressor_makeup,
            _saturator: saturator,
            saturator_config,
            bs2b,
            crossfeed_bypass,
            rgvolume: rgvolume.clone(),
            rgvolume_child,
            rglimiter,
            spectrum,
            volume,
            queue_sink: queue_sink.clone(),
            sink,
            audio_buffer_ms: 600,
            dsp_block_size: 2048,
            state: PlaybackState::Stopped,
            cached_duration: None,
            dsp_params: DspParams::default(),
            cached_capabilities: DspParams::default().engine.capabilities(),
            last_active_dsp: None,
            equalizer_state: EqualizerState::default(),
            bass_boost_db: 0.0,
            eq_preamp_db: 0.0,
            user_preamp_db: 0.0,
            parametric_eq_state: ParametricEqState::default(),
            dynamics_state: DynamicsState::default(),
            replaygain_config: ReplayGainConfig::default(),
            source_track_gain: None,
            crossfeed_config: CrossfeedConfig::default(),
            silence_trimming_config: SilenceTrimmingConfig::default(),
            reverb_enabled: false,
            reverb_room_size: 0.5,
            reverb_damping: 0.2,
            reverb_width: 1.0,
            reverb_level: 0.0,
            base_media_pos: Duration::ZERO,
            base_sink_pts: Duration::ZERO,
            pending_seek: None,
            deferred_seek_muted: false,
            deferred_seek_started_at: None,
            seek_seq: 0,
            source_gen: 0,
            _stereo_widener: stereo_widener,
            stereo_widener_config,
            crossfade_duration_ms: 1500,
            stem_mixer_elements: None,
            stem_mixer_state: StemMixerState::default(),
            original_track_uri: None,
            active_stem_project_id: None,
        }));
        // Sync rglimiter with the default limiter and ReplayGain settings.
        inner.lock_safe().apply_limiter_state();

        let queue = Arc::new(Mutex::new(PlaybackQueue::new()));
        let stop_after_current = Arc::new(AtomicBool::new(false));
        let fade_generation = Arc::new(AtomicU64::new(0));
        let fading_in_gen = Arc::new(AtomicU64::new(0));
        let source_gen = Arc::new(AtomicU64::new(0));
        let volume_fader = Some(fades::VolumeFader::spawn(
            volume_element.clone(),
            Arc::clone(&fade_generation),
        ));
        let silence_trimming_enabled = Arc::new(AtomicBool::new(false));
        Ok(Self {
            inner,
            queue,
            stop_after_current,
            before_next_hook: Arc::new(OnceLock::new()),
            stream_uri_resolver: Arc::new(OnceLock::new()),
            fade_generation,
            fading_in_gen,
            source_gen,
            load_generation: Arc::new(AtomicU64::new(0)),
            loading_gen: Arc::new(AtomicU64::new(0)),
            dsp_resync_gen: Arc::new(AtomicU64::new(0)),
            defer_remote_eos: Arc::new(AtomicBool::new(false)),
            manual_switches: Arc::new(AtomicU32::new(0)),
            volume_element,
            atomic_volume,
            volume_fader,
            silence_trimming_enabled,
            clip_latched,
            preferred_output: Arc::new(Mutex::new(None)),
            source_lock: Arc::new(Mutex::new(())),
            reverb_switch_lock: Arc::new(Mutex::new(())),
            reverb_target: Arc::new(AtomicBool::new(false)),
            reverb_probe_pending: Arc::new(AtomicBool::new(false)),
            spectrum_sync: Arc::new(Mutex::new(crate::spectrum_sync::SpectrumSync::new())),
        })
    }
}
