//! DSP parameters (pitch, tempo, rate, engine) and buffer sizes.

use super::*;
use crate::analyser::VisualFrameSink;

impl AudioEngine {
    /// Updates the DSP parameters on the fly.
    pub fn set_dsp_params(&self, params: DspParams) -> Result<(), AudioEngineError> {
        params.validate()?;
        let change = self.dsp_change_lock.lock_safe();
        // Selecting an engine prepares its processor (expensive), outside the `inner` lock, so
        // `position()`, MPRIS and the ticker don't wait.
        self.graph.dsp.set_params(params)?;
        let mut inner = self.inner.lock_safe();

        // Remembered for the way back from Bypass, which keeps the engine but not its settings.
        if params.engine != DspEngine::Bypass {
            inner.last_active_dsp = Some(params);
        } else if let Some(last) = &mut inner.last_active_dsp {
            *last = DspParams {
                engine: last.engine,
                ..params
            };
        }

        // Before changing speed parameters (tempo/rate), sync the timeline's base point.
        // This prevents any position jumps while sliders move during playback.
        let previous = inner.dsp_params;
        if (previous.speed() - params.speed()).abs() > 1e-4 || previous.engine != params.engine {
            inner.rebase_to_now();
        }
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

    /// Sets the pitch in semitones on the fly.
    pub fn set_pitch_semitones(&self, semitones: f64) -> Result<(), AudioEngineError> {
        let current = self.dsp_params();
        self.set_dsp_params(DspParams {
            pitch_semitones: semitones,
            ..current
        })
    }

    /// Sets the tempo multiplier on the fly.
    pub fn set_tempo_ratio(&self, tempo_ratio: f64) -> Result<(), AudioEngineError> {
        let current = self.dsp_params();
        self.set_dsp_params(DspParams {
            tempo_ratio,
            ..current
        })
    }

    /// Sets the rate multiplier on the fly.
    pub fn set_rate_ratio(&self, rate_ratio: f64) -> Result<(), AudioEngineError> {
        let current = self.dsp_params();
        self.set_dsp_params(DspParams {
            rate_ratio,
            ..current
        })
    }

    /// Returns the current DSP parameters.
    pub fn dsp_params(&self) -> DspParams {
        self.inner.lock_safe().dsp_params
    }

    /// Sets the audio output buffer size in milliseconds (queue length before the sink).
    /// Default: 600 ms (allowed values: 50 ms - 4000 ms).
    pub fn set_audio_buffer_duration_ms(&self, buffer_ms: u64) -> Result<(), AudioEngineError> {
        let clamped = buffer_ms.clamp(50, 4000);
        let Graph {
            queue_sink, sink, ..
        } = &*self.graph;
        queue_sink.set_property("max-size-time", clamped * 1_000_000);
        queue_sink.set_property("min-threshold-time", 0u64);
        if sink.find_property("buffer-time").is_some() {
            sink.set_property("buffer-time", (clamped * 1000) as i64);
        } else if sink.find_property("processing-deadline").is_some() {
            sink.set_property(
                "processing-deadline",
                (clamped / 25).clamp(10, 25) * 1_000_000,
            );
        }
        info!(
            "Audio output buffer updated to {} ms (queue: {} ms, buffer-time)",
            clamped, clamped
        );
        Ok(())
    }

    /// Returns the current audio output buffer size in milliseconds (default 600 ms).
    pub fn audio_buffer_duration_ms(&self) -> u64 {
        self.graph.queue_sink.property::<u64>("max-size-time") / 1_000_000
    }

    /// Sets the DSP processing block size in frames.
    /// Default: 2048 frames (~46 ms). Allowed values: 512 to 16384 frames.
    pub fn set_dsp_block_size(&self, block_size: usize) -> Result<(), AudioEngineError> {
        self.graph.dsp.set_block_size(block_size);
        info!("DSP block size updated to {} frames", self.dsp_block_size());
        Ok(())
    }

    /// Returns the current DSP block size in frames (default 2048 frames).
    pub fn dsp_block_size(&self) -> usize {
        self.graph.dsp.block_size()
    }

    /// Returns the currently negotiated `(sample_rate, channels)` from the pipeline, if known.
    pub fn stream_format(&self) -> Option<(u32, u32)> {
        let format = self.graph.dsp.stream_format();
        format.map(|f| (f.sample_rate, f.channels))
    }

    /// Switches the DSP engine (SoundTouch, Rubber Band or Bypass).
    pub fn set_dsp_engine(&self, engine: DspEngine) -> Result<(), AudioEngineError> {
        let change = self.dsp_change_lock.lock_safe();
        let current = self.dsp_params();
        if current.engine == engine {
            return Ok(());
        }

        let is_active_playback = self.state() != PlaybackState::Stopped;
        // Live radio cannot: the failed seek would be kept and mute the next Play.
        let can_seek = is_active_playback && self.can_seek();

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

        // Bypass keeps the current values for the status, so they aren't reset when a processing
        // engine comes back. That one restores the values saved before.
        let target_params = match (engine, inner.last_active_dsp) {
            (DspEngine::Bypass, _) | (_, None) => current,
            (_, Some(remembered)) => remembered,
        }
        .for_engine(engine);

        // Preparing the engine is expensive: outside the `inner` lock, as in `set_dsp_params`.
        drop(inner);
        self.graph.dsp.set_params(target_params)?;
        let mut inner = self.inner.lock_safe();
        if entering_from_bypass || (is_active_playback && !can_seek) {
            inner.rebase_to_now();
        } else {
            inner.transport.rebase(current_pos, current_pos);
        }
        inner.dsp_params = target_params;
        drop(inner);
        drop(change);

        // If playback is active, seek to the current position right away.
        // That flushes desynchronised samples buffered in the queues and makes sure
        // the new engine (or the clean Bypass stream) starts at exactly the same second
        // with perfectly aligned GStreamer PTS timestamps (no flanging or stutter).
        if can_seek
            && !entering_from_bypass
            && let Err(e) = self.seek(current_pos)
        {
            warn!("Resync seek failed after the DSP engine change: {:?}", e);
        }

        info!("Switched the DSP engine to {}", engine.capabilities().name);
        Ok(())
    }

    /// Sends the levels and spectrum of what is being heard to `sink`, up to 60 times a second while
    /// audio plays. `None` stops the analyser, which then costs nothing.
    pub fn set_visual_frame_sink(&self, sink: Option<VisualFrameSink>) {
        self.analyser.set_sink(sink);
    }

    /// Lowers the visual frames to 15 a second, for a picture nobody watches closely.
    pub fn set_visual_frames_slow(&self, slow: bool) {
        self.analyser.set_slow(slow);
    }

    /// Drops the audio buffered downstream of the DSP element so a pitch / tempo / rate change
    /// is heard (and drawn by the spectrum and waveform) now, not after the queue and sink
    /// latency. Runs on its own thread so the IPC command is not delayed, and is
    /// debounced: only the newest change in a burst performs the flush seek.
    fn resync_after_dsp_change(&self) {
        let engine = self.clone();
        let source_gen = self.source_gen.load(Ordering::SeqCst);
        self.dsp_resync
            .schedule(crate::dsp_resync::DSP_RESYNC_DEBOUNCE, move || {
                // Stopped or switched track meanwhile: a seek would only store a stale target.
                // Live radio: the failed seek would be kept and mute the next Play.
                if engine.state() != PlaybackState::Playing
                    || engine.source_gen.load(Ordering::SeqCst) != source_gen
                    || !engine.can_seek()
                {
                    return;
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
