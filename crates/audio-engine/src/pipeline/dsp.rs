//! DSP parameters (pitch, tempo, rate, engine), reverb and buffer sizes.

use super::*;
use crate::analyser::VisualFrameSink;

impl AudioEngine {
    /// Updates the DSP parameters on the fly.
    pub fn set_dsp_params(&self, params: DspParams) -> Result<(), AudioEngineError> {
        params.validate()?;
        let change = self.dsp_change_lock.lock_safe();
        // Selecting an engine prepares its processor (expensive), outside the `inner` lock, so
        // `position()`, MPRIS and the ticker don't wait.
        let dsp = self.inner.lock_safe().dsp.clone();
        dsp.set_params(params)?;
        let mut inner = self.inner.lock_safe();

        // If the parameters belong to a processing engine, remember them
        if params.engine != DspEngine::Bypass {
            inner.last_active_dsp = Some(params);
        } else if let Some(ref mut last) = inner.last_active_dsp {
            last.pitch_semitones = params.pitch_semitones;
            last.tempo_ratio = params.tempo_ratio;
            last.rate_ratio = params.rate_ratio;
        }

        // Before changing speed parameters (tempo/rate), sync the timeline's base point.
        // This prevents any position jumps while sliders move during playback.
        let old_speed = if inner.dsp_params.is_bypass() {
            1.0
        } else {
            (inner.dsp_params.tempo_ratio * inner.dsp_params.rate_ratio).max(0.01)
        };
        let new_speed = if params.is_bypass() {
            1.0
        } else {
            (params.tempo_ratio * params.rate_ratio).max(0.01)
        };

        if (old_speed - new_speed).abs() > 1e-4 || inner.dsp_params.engine != params.engine {
            let current_media = Self::calculate_media_position(&mut inner)
                .unwrap_or(inner.transport.base_media_pos);
            let current_sink =
                Self::query_raw_sink_position(&inner).unwrap_or(inner.transport.base_sink_pts);
            inner.transport.base_media_pos = current_media;
            inner.transport.base_sink_pts = current_sink;
        }

        if inner.dsp_params.engine != params.engine {
            inner.cached_capabilities = params.engine.capabilities();
        }
        let previous = inner.dsp_params;
        let resync = inner.transport.state == PlaybackState::Playing
            && crate::dsp_resync::needs_flush_resync(&previous, &params);
        inner.dsp_params = params;
        debug!(
            "DSP updated: engine={:?}, pitch={:.2} st, tempo={:.2}x, rate={:.2}x",
            params.engine, params.pitch_semitones, params.tempo_ratio, params.rate_ratio
        );
        drop(inner);
        drop(change);
        if resync {
            self.resync_after_dsp_change();
        }
        Ok(())
    }

    /// Sets the reverb parameters, dynamically linking or unlinking `freeverb` between `queue_sink`
    /// and `equalizer_10bands` via an `IDLE` pad probe when enabled state changes.
    pub fn set_reverb_params(
        &self,
        enabled: bool,
        room_size: f64,
        damping: f64,
        width: f64,
        level: f64,
    ) {
        let _reverb_guard = self.reverb_switch_lock.lock_safe();

        let relink_targets = {
            let mut inner = self.inner.lock_safe();
            inner.effects.reverb_enabled = enabled;
            inner.effects.reverb_room_size = room_size.clamp(0.0, 1.0);
            inner.effects.reverb_damping = damping.clamp(0.0, 1.0);
            inner.effects.reverb_width = width.clamp(0.0, 1.0);
            inner.effects.reverb_level = level.clamp(0.0, 1.0);
            self.reverb_target.store(enabled, Ordering::Release);

            if let Some(ref fv) = inner.freeverb {
                let actual_level = if enabled {
                    inner.effects.reverb_level as f32
                } else {
                    0.0f32
                };
                fv.set_property("level", actual_level);
                fv.set_property("room-size", inner.effects.reverb_room_size as f32);
                fv.set_property("damping", inner.effects.reverb_damping as f32);
                fv.set_property("width", inner.effects.reverb_width as f32);

                let linked = Self::is_fv_linked(inner.reverb_upstream(), fv);
                if linked != enabled || self.reverb_probe_pending.load(Ordering::Acquire) {
                    Some((
                        inner.pipeline.clone(),
                        inner.reverb_upstream().clone(),
                        fv.clone(),
                        inner.equalizer.clone(),
                    ))
                } else {
                    None
                }
            } else {
                None
            }
        };

        if let Some((pipeline, upstream, fv, equalizer)) = relink_targets {
            self.relink_reverb(pipeline, upstream, fv, equalizer, enabled);
        }
    }

    pub(super) fn is_fv_linked(upstream: &gst::Element, fv: &gst::Element) -> bool {
        upstream
            .static_pad("src")
            .and_then(|pad| pad.peer())
            .and_then(|peer| peer.parent_element())
            .is_some_and(|parent| parent == *fv)
    }

    /// `freeverb` when it is neither wanted nor linked. It must be parked whenever the
    /// pipeline stops, or restarting the pipeline would start the orphaned element too.
    pub(super) fn unused_reverb(&self, inner: &PipelineInner) -> Option<gst::Element> {
        if self.reverb_target.load(Ordering::Acquire) {
            return None;
        }
        inner
            .freeverb
            .as_ref()
            .filter(|fv| !Self::is_fv_linked(inner.reverb_upstream(), fv))
            .cloned()
    }

    /// Locks an unlinked `freeverb` in `Null`.
    pub(super) fn park_reverb(freeverb: Option<gst::Element>) {
        if let Some(fv) = freeverb {
            fv.set_locked_state(true);
            let _ = fv.set_state(gst::State::Null);
        }
    }

    fn relink_reverb(
        &self,
        pipeline: gst::Pipeline,
        upstream: gst::Element,
        fv: gst::Element,
        equalizer: gst::Element,
        enable: bool,
    ) {
        // Ensure `freeverb` matches the pipeline state before linking it in.
        if enable {
            fv.set_locked_state(false);
            let _ = fv.sync_state_with_parent();
        }

        // If a deferred probe from a paused state is already armed, updating `reverb_target`
        // (done above) is sufficient; avoid stacking redundant `IDLE` probes.
        if self.reverb_probe_pending.swap(true, Ordering::AcqRel) {
            return;
        }

        let Some(upstream_src) = upstream.static_pad("src") else {
            self.reverb_probe_pending.store(false, Ordering::Release);
            return;
        };

        let target = Arc::clone(&self.reverb_target);
        let pending = Arc::clone(&self.reverb_probe_pending);
        let done = Arc::new((Mutex::new(false), std::sync::Condvar::new()));
        let done_probe = Arc::clone(&done);
        let fv_probe = fv.clone();
        let upstream_probe = upstream.clone();
        let eq_probe = equalizer.clone();

        upstream_src.add_probe(gst::PadProbeType::IDLE, move |_pad, _info| {
            let want = target.load(Ordering::Acquire);
            let linked = AudioEngine::is_fv_linked(&upstream_probe, &fv_probe);
            if want && !linked {
                upstream_probe.unlink(&eq_probe);
                if upstream_probe.link(&fv_probe).is_err() || fv_probe.link(&eq_probe).is_err() {
                    warn!("Failed to link freeverb dynamically; falling back to direct queue->EQ");
                    upstream_probe.unlink(&fv_probe);
                    fv_probe.unlink(&eq_probe);
                    let _ = upstream_probe.link(&eq_probe);
                }
            } else if !want && linked {
                upstream_probe.unlink(&fv_probe);
                fv_probe.unlink(&eq_probe);
                if upstream_probe.link(&eq_probe).is_err() {
                    warn!("Failed to relink the output queue directly to equalizer after unlinking freeverb");
                }
            }
            pending.store(false, Ordering::Release);
            let (mtx, cv) = &*done_probe;
            if let Ok(mut guard) = mtx.lock() {
                *guard = true;
                cv.notify_all();
            }
            gst::PadProbeReturn::Remove
        });

        let wait_limit = if pipeline.current_state() == gst::State::Paused {
            Duration::from_millis(20)
        } else {
            Duration::from_millis(1000)
        };
        let (mtx, cv) = &*done;
        let finished = mtx
            .lock()
            .ok()
            .and_then(|guard| cv.wait_timeout_while(guard, wait_limit, |done| !*done).ok())
            .is_some_and(|(guard, _)| *guard);

        // Transition `freeverb` back to `Null` outside the streaming thread once unlinked.
        if finished && !enable && !Self::is_fv_linked(&upstream, &fv) {
            fv.set_locked_state(true);
            let _ = fv.set_state(gst::State::Null);
        }
    }

    /// Returns whether `freeverb` is currently linked between `queue_sink` and `equalizer_10bands`.
    pub fn is_reverb_linked(&self) -> bool {
        let inner = self.inner.lock_safe();
        inner
            .freeverb
            .as_ref()
            .is_some_and(|fv| Self::is_fv_linked(inner.reverb_upstream(), fv))
    }

    /// Returns the current reverb parameters (enabled, room_size, damping, width, level).
    pub fn reverb_params(&self) -> (bool, f64, f64, f64, f64) {
        let inner = self.inner.lock_safe();
        (
            inner.effects.reverb_enabled,
            inner.effects.reverb_room_size,
            inner.effects.reverb_damping,
            inner.effects.reverb_width,
            inner.effects.reverb_level,
        )
    }

    /// Sets the pitch in semitones on the fly.
    pub fn set_pitch_semitones(&self, semitones: f64) -> Result<(), AudioEngineError> {
        let current = self.dsp_params();
        let updated = DspParams::new(
            current.engine,
            semitones,
            current.tempo_ratio,
            current.rate_ratio,
        )?;
        self.set_dsp_params(updated)
    }

    /// Sets the tempo multiplier on the fly.
    pub fn set_tempo_ratio(&self, tempo_ratio: f64) -> Result<(), AudioEngineError> {
        let current = self.dsp_params();
        let updated = DspParams::new(
            current.engine,
            current.pitch_semitones,
            tempo_ratio,
            current.rate_ratio,
        )?;
        self.set_dsp_params(updated)
    }

    /// Sets the rate multiplier on the fly.
    pub fn set_rate_ratio(&self, rate_ratio: f64) -> Result<(), AudioEngineError> {
        let current = self.dsp_params();
        let updated = DspParams::new(
            current.engine,
            current.pitch_semitones,
            current.tempo_ratio,
            rate_ratio,
        )?;
        self.set_dsp_params(updated)
    }

    /// Returns the current DSP parameters.
    pub fn dsp_params(&self) -> DspParams {
        let inner = self.inner.lock_safe();
        inner.dsp_params
    }

    /// Sets the audio output buffer size in milliseconds (queue length before the sink).
    /// Default: 600 ms (allowed values: 50 ms - 4000 ms).
    pub fn set_audio_buffer_duration_ms(&self, buffer_ms: u64) -> Result<(), AudioEngineError> {
        let mut inner = self.inner.lock_safe();
        let clamped = buffer_ms.clamp(50, 4000);
        inner.audio_buffer_ms = clamped;
        let time_ns = clamped * 1_000_000u64;
        inner.queue_sink.set_property("max-size-time", time_ns);
        inner.queue_sink.set_property("min-threshold-time", 0u64);
        if inner.sink.find_property("buffer-time").is_some() {
            let buffer_us = (clamped * 1000) as i64;
            inner.sink.set_property("buffer-time", buffer_us);
        } else if inner.sink.find_property("processing-deadline").is_some() {
            let deadline_ns = (clamped / 25).clamp(10, 25) * 1_000_000u64;
            inner.sink.set_property("processing-deadline", deadline_ns);
        }
        info!(
            "Audio output buffer updated to {} ms (queue: {} ms, buffer-time)",
            clamped, clamped
        );
        Ok(())
    }

    /// Returns the current audio output buffer size in milliseconds (default 600 ms).
    pub fn audio_buffer_duration_ms(&self) -> u64 {
        let inner = self.inner.lock_safe();
        inner.audio_buffer_ms
    }

    /// Sets the DSP processing block size in frames.
    /// Default: 2048 frames (~46 ms). Allowed values: 512 to 16384 frames.
    pub fn set_dsp_block_size(&self, block_size: usize) -> Result<(), AudioEngineError> {
        let clamped = block_size.clamp(512, 16384);
        // `set_block_size` prepares both processors again (expensive), outside the
        // `inner` lock, so `position()`, MPRIS and commands don't wait.
        let dsp = {
            let mut inner = self.inner.lock_safe();
            inner.dsp_block_size = clamped;
            inner.dsp.clone()
        };
        dsp.set_block_size(clamped);
        info!("DSP block size updated to {} frames", clamped);
        Ok(())
    }

    /// Returns the current DSP block size in frames (default 2048 frames).
    pub fn dsp_block_size(&self) -> usize {
        let inner = self.inner.lock_safe();
        inner.dsp_block_size
    }

    /// Returns the currently negotiated `(sample_rate, channels)` from the pipeline, if known.
    pub fn stream_format(&self) -> Option<(u32, u32)> {
        let dsp = {
            let inner = self.inner.lock_safe();
            inner.dsp.clone()
        };
        dsp.stream_format().map(|f| (f.sample_rate, f.channels))
    }

    /// Switches the DSP engine (SoundTouch, Rubber Band or Bypass).
    pub fn set_dsp_engine(&self, engine: DspEngine) -> Result<(), AudioEngineError> {
        let change = self.dsp_change_lock.lock_safe();
        let current = self.dsp_params();
        if current.engine == engine {
            return Ok(());
        }

        let is_active_playback = {
            let inner = self.inner.lock_safe();
            inner.transport.state == PlaybackState::Playing
                || inner.transport.state == PlaybackState::Paused
        };

        // Compute the current position in the source track before switching engines
        let current_pos = self.position().unwrap_or(Duration::ZERO);

        let mut inner = self.inner.lock_safe();

        // Going from Bypass into processing needs no seek: in Bypass buffers pass unchanged
        // (stream time == media time), so the engine starts from the next buffer's PTS and the
        // timeline only needs rebasing (as with an on-the-fly tempo change). Other transitions
        // (to Bypass, Rubber Band <-> SoundTouch) carry accumulated PTS drift and still seek.
        let entering_from_bypass = is_active_playback
            && current.engine == DspEngine::Bypass
            && engine != DspEngine::Bypass;

        // When leaving an active DSP engine (RubberBand / SoundTouch), remember its parameters
        if current.engine != DspEngine::Bypass {
            inner.last_active_dsp = Some(current);
        }

        let caps = engine.capabilities();
        let target_params = match engine {
            DspEngine::Bypass => {
                // Going to Bypass: keep the user's current parameters in the status
                // so they aren't reset when a processing engine comes back
                DspParams {
                    engine: DspEngine::Bypass,
                    pitch_semitones: current.pitch_semitones,
                    tempo_ratio: current.tempo_ratio,
                    rate_ratio: current.rate_ratio,
                }
            }
            target_engine => {
                // Back to RubberBand or SoundTouch:
                // restore the parameter values saved before switching to Bypass.
                let remembered = inner.last_active_dsp.unwrap_or(current);
                DspParams {
                    engine: target_engine,
                    pitch_semitones: remembered
                        .pitch_semitones
                        .clamp(caps.min_pitch_semitones, caps.max_pitch_semitones),
                    tempo_ratio: remembered
                        .tempo_ratio
                        .clamp(caps.min_tempo_ratio, caps.max_tempo_ratio),
                    rate_ratio: remembered.rate_ratio.clamp(0.15, 4.0),
                }
            }
        };

        // Preparing the engine is expensive: outside the `inner` lock, as in `set_dsp_params`.
        let dsp = inner.dsp.clone();
        drop(inner);
        dsp.set_params(target_params)?;
        let mut inner = self.inner.lock_safe();
        let rebase_media = Self::calculate_media_position(&mut inner).unwrap_or(current_pos);
        let rebase_sink =
            Self::query_raw_sink_position(&inner).unwrap_or(inner.transport.base_sink_pts);
        inner.dsp_params = target_params;
        inner.cached_capabilities = caps.clone();
        if entering_from_bypass {
            inner.transport.base_media_pos = rebase_media;
            inner.transport.base_sink_pts = rebase_sink;
        } else {
            inner.transport.base_media_pos = current_pos;
            inner.transport.base_sink_pts = current_pos;
        }
        drop(inner);
        drop(change);

        // If playback is active, seek to the current position right away.
        // That flushes desynchronised samples buffered in the queues and makes sure
        // the new engine (or the clean Bypass stream) starts at exactly the same second
        // with perfectly aligned GStreamer PTS timestamps (no flanging or stutter).
        if is_active_playback
            && !entering_from_bypass
            && let Err(e) = self.seek(current_pos)
        {
            warn!("Resync seek failed after the DSP engine change: {:?}", e);
        }

        info!("Switched the DSP engine to {}", caps.name);
        Ok(())
    }

    /// Returns the properties and limits of the current DSP engine.
    pub fn dsp_capabilities(&self) -> DspCapabilities {
        self.inner.lock_safe().cached_capabilities.clone()
    }

    /// Sends the levels and spectrum of what is being heard to `sink`, 60 times a second while
    /// audio plays. `None` stops the analyser, which then costs nothing.
    pub fn set_visual_frame_sink(&self, sink: Option<VisualFrameSink>) {
        self.analyser.set_sink(sink);
    }
}

impl AudioEngine {
    /// Drops the audio buffered downstream of the DSP element so a pitch / tempo / rate change
    /// is heard (and drawn by the spectrum and waveform) now, not after the queue and sink
    /// latency. Runs on its own thread so the IPC command is not delayed, and is
    /// debounced: only the newest change in a burst performs the flush seek.
    fn resync_after_dsp_change(&self) {
        let (engine, source_gen) = (self.clone(), self.inner.lock_safe().transport.source_gen);
        self.dsp_resync
            .schedule(crate::dsp_resync::DSP_RESYNC_DEBOUNCE, move || {
                {
                    // Stopped or switched track meanwhile: a seek would only store a stale target.
                    let inner = engine.inner.lock_safe();
                    if inner.transport.state != PlaybackState::Playing
                        || inner.transport.source_gen != source_gen
                    {
                        return;
                    }
                }
                let Some(position) = engine.position() else {
                    return;
                };
                if let Err(e) = engine.seek_with_fade(position, true) {
                    warn!("Resync seek failed after a DSP parameter change: {:?}", e);
                }
            });
    }
}
