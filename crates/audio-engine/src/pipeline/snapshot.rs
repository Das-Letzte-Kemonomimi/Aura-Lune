//! Single-lock playback status snapshot for the UI ticker and commands.

use super::*;
use domain::bit_perfect::{PcmFormat, ProcessingStage, SignalPath, active_stages, dither_bits};
use domain::output_path::AudioPathInfo;
use gstreamer_audio as gst_audio;

fn pcm_format(info: &gst_audio::AudioInfo) -> PcmFormat {
    let format = info.format_info();
    PcmFormat {
        bits: format.depth(),
        float: format.is_float(),
    }
}

/// Complete engine state captured under a single `inner` + `queue` pass.
#[derive(Debug, Clone)]
pub struct EngineStatusSnapshot {
    pub state: PlaybackState,
    pub position: Option<Duration>,
    pub duration: Option<Duration>,
    pub volume: f64,
    pub dsp_params: DspParams,
    pub capabilities: DspCapabilities,
    pub loop_mode: LoopMode,
    pub shuffle: bool,
    pub stop_after_current: bool,
    pub current_index: Option<usize>,
    pub shuffle_cursor: usize,
    pub queue_items_revision: u64,
    pub current_item: Option<QueueItem>,
    pub current_uri: Option<String>,
    pub equalizer_enabled: bool,
    pub equalizer_bands: [f64; 10],
    pub parametric_eq_enabled: bool,
    pub compressor_enabled: bool,
    pub saturator_enabled: bool,
    pub limiter_enabled: bool,
    pub clip_detected: bool,
    pub replaygain_config: ReplayGainConfig,
    pub replaygain_status: (f64, f64, bool),
    pub is_stems_active: bool,
    pub active_stem_project_id: Option<i64>,
    pub is_loading: bool,
    /// Stages that currently change samples, in signal-chain order. Empty means bit-perfect.
    pub processing_stages: Vec<ProcessingStage>,
    pub crossfade_duration_ms: u64,
    pub silence_trimming: SilenceTrimmingConfig,
    /// See [`AudioEngine::is_overlapping`].
    pub is_overlapping: bool,
    /// Formats, buffer and latency on the way to the output.
    pub audio_path: AudioPathInfo,
}

/// The formats at both ends of the pipeline.
struct PathEnds {
    decoded: Option<gst_audio::AudioInfo>,
    output_caps: Option<gst::Caps>,
    output: Option<gst_audio::AudioInfo>,
}

impl PipelineInner {
    /// Whether the previous track is still fading out under the current one.
    pub(super) fn is_overlapping(&self) -> bool {
        self.source
            .deck
            .as_ref()
            .is_some_and(|d| d.outgoing.is_some())
    }

    /// What the current track's decoder delivers, once decoding has started, and what the output
    /// element has negotiated.
    fn path_ends(&self) -> PathEnds {
        let deck = self.source.deck.as_ref();
        let output_caps = self
            .sink
            .static_pad("sink")
            .and_then(|pad| pad.current_caps());
        PathEnds {
            decoded: deck.and_then(|deck| deck.current.decoded_info()),
            output: output_caps
                .as_ref()
                .and_then(|caps| gst_audio::AudioInfo::from_caps(caps).ok()),
            output_caps,
        }
    }

    /// Switches the output dither to match what happens to the samples now.
    fn update_dither(&self, volume: f64) {
        // The signal path is not worked out for float and deep outputs, which take no dither.
        let ends = self.path_ends();
        let bits = ends
            .output
            .as_ref()
            .map(pcm_format)
            .filter(|output| output.takes_dither())
            .and_then(|output| dither_bits(&self.signal_path(&ends, volume), output));
        self.dither_bits.store(bits.unwrap_or(0), Ordering::Relaxed);
    }

    /// What can be measured on the way to the output right now.
    fn audio_path(&self, ends: &PathEnds) -> AudioPathInfo {
        let source = ends.decoded.as_ref();
        let output = ends.output_caps.as_ref().and_then(|caps| caps.structure(0));
        let unsigned = |value: i32| u32::try_from(value).ok();
        AudioPathInfo {
            source_sample_rate: source.map(|info| info.rate()),
            source_channels: source.map(|info| info.channels()),
            // A processor's latency depends on the stream, so without one only zero is certain.
            dsp_latency_ms: self
                .dsp
                .latency_ms()
                .filter(|&latency| latency == 0.0 || output.is_some()),
            sink: self
                .sink
                .factory()
                .map(|factory| factory.name().to_string()),
            output_format: output.and_then(|s| s.get::<String>("format").ok()),
            output_sample_rate: output
                .and_then(|s| s.get::<i32>("rate").ok())
                .and_then(unsigned),
            // Read back from the element, so it is the size that runs.
            buffer_ms: self.queue_sink.property::<u64>("max-size-time") / 1_000_000,
        }
    }

    /// What the pipeline does to the audio right now, for the bit-perfect rule.
    fn signal_path(&self, ends: &PathEnds, volume: f64) -> SignalPath {
        let decoded = ends.decoded.as_ref();
        // Comparing the two ends finds a conversion wherever in the pipeline it happens.
        let ends = decoded.zip(ends.output.as_ref());
        SignalPath {
            stems_active: self.source.stem_mixer_elements.is_some(),
            crossfade_active: self.is_overlapping(),
            // Above the chain's limit the audio is resampled even if the output goes back up.
            resampled: decoded
                .is_some_and(|info| info.rate() > crate::dsp_node::MAX_SAMPLE_RATE as u32)
                || ends.is_some_and(|(from, to)| from.rate() != to.rate()),
            channels_mixed: ends.is_some_and(|(from, to)| from.channels() != to.channels()),
            samples_converted: ends
                .is_some_and(|(from, to)| !pcm_format(from).survives(pcm_format(to))),
            dsp_engine_active: self.dsp_params.engine != DspEngine::Bypass,
            tempo_ratio: self.dsp_params.tempo_ratio,
            pitch_semitones: self.dsp_params.pitch_semitones,
            rate_ratio: self.dsp_params.rate_ratio,
            reverb_active: self.effects.reverb_enabled && self.freeverb.is_some(),
            graphic_eq_enabled: self.effects.equalizer_state.enabled,
            // Read back from the element, so it is exactly the gain that runs.
            preamp_db: 20.0 * self.peq_preamp.property::<f64>("volume").log10(),
            parametric_eq_enabled: self.effects.parametric_eq_state.enabled,
            parametric_eq_bands: self.effects.parametric_eq_state.bands.len(),
            bass_boost_db: self.effects.bass_boost_db,
            compressor_enabled: self.effects.dynamics_state.compressor.enabled,
            saturator: self.effects.dynamics_state.saturator,
            stereo_widener: self.stereo_widener_config.load(),
            crossfeed_active: self.effects.crossfeed_config.enabled && self.bs2b.is_some(),
            replaygain_mode: self.effects.replaygain_config.mode,
            limiter_active: self.effective_limiter_enabled(),
            volume,
        }
    }
}

impl AudioEngine {
    /// Runs with every event poll, so a change of the signal path is dithered within one tick.
    pub(super) fn refresh_dither(&self) {
        let volume = self.volume();
        self.inner.lock_safe().update_dither(volume);
    }

    /// Captures the full playback state while holding `inner` once and `queue` once
    /// (respecting the `inner` -> `queue` lock order).
    pub fn status_snapshot(&self) -> EngineStatusSnapshot {
        let mut inner = self.inner.lock_safe();
        let duration = Self::duration_locked(&mut inner);
        let position = Self::calculate_media_position(&mut inner);

        let state = inner.transport.state;
        let dsp_params = inner.dsp_params;
        let capabilities = inner.cached_capabilities.clone();
        let current_uri = inner.source.current_uri.clone();
        let equalizer_enabled = inner.effects.equalizer_state.enabled;
        let equalizer_bands = inner.effects.equalizer_state.bands;
        let parametric_eq_enabled = inner.effects.parametric_eq_state.enabled;
        let compressor_enabled = inner.effects.dynamics_state.compressor.enabled;
        let saturator_enabled = inner.effects.dynamics_state.saturator.enabled;
        let limiter_enabled = inner.effects.dynamics_state.limiter.enabled;
        let replaygain_config = inner.effects.replaygain_config;
        let replaygain_status = if replaygain_config.mode == ReplayGainMode::Off {
            (0.0, 0.0, inner.effective_limiter_enabled())
        } else {
            let (target, result) = inner.replaygain_gains();
            (target, result, inner.effective_limiter_enabled())
        };
        let is_stems_active = inner.source.stem_mixer_elements.is_some();
        let active_stem_project_id = inner.source.active_stem_project_id;
        let volume = self.volume();
        let ends = inner.path_ends();
        let processing_stages = active_stages(&inner.signal_path(&ends, volume));
        let crossfade_duration_ms = inner.transport.crossfade_duration_ms;
        let silence_trimming = inner.effects.silence_trimming_config;
        let is_overlapping = inner.is_overlapping();
        let audio_path = inner.audio_path(&ends);

        let (loop_mode, shuffle, current_index, shuffle_cursor, queue_items_revision, current_item) = {
            let q = self.queue.lock_safe();
            (
                q.loop_mode,
                q.shuffle,
                q.current_index,
                q.shuffle_cursor,
                q.items_revision,
                q.current_item().cloned(),
            )
        };
        drop(inner);

        EngineStatusSnapshot {
            state,
            position,
            duration,
            volume,
            dsp_params,
            capabilities,
            loop_mode,
            shuffle,
            stop_after_current: self.stop_after_current(),
            current_index,
            shuffle_cursor,
            queue_items_revision,
            current_item,
            current_uri,
            equalizer_enabled,
            equalizer_bands,
            parametric_eq_enabled,
            compressor_enabled,
            saturator_enabled,
            limiter_enabled,
            clip_detected: self.clip_detected(),
            replaygain_config,
            replaygain_status,
            is_stems_active,
            active_stem_project_id,
            is_loading: self.loading_gen.load(Ordering::SeqCst) != 0,
            processing_stages,
            crossfade_duration_ms,
            silence_trimming,
            is_overlapping,
            audio_path,
        }
    }
}

impl AudioEngine {
    /// Names of the elements from `queue_in` to the sink, following the linked src pads
    /// (diagnostics and graph-order tests; runs on the control plane).
    pub fn element_chain(&self) -> Vec<String> {
        let mut chain = Vec::new();
        let mut current = Some(self.inner.lock_safe().queue_in.clone());
        while let Some(element) = current {
            chain.push(element.name().to_string());
            if chain.len() > 64 {
                break; // defensive: a loop would be a broken graph
            }
            current = element
                .static_pad("src")
                .and_then(|pad| pad.peer())
                .and_then(|peer| peer.parent_element());
        }
        chain
    }
}
