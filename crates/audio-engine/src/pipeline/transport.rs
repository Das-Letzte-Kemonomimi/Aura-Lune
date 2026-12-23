//! Playback control: play/pause/stop, seeking and position.

use super::*;

pub(super) struct PreparedPlayback {
    pub pipeline: gst::Pipeline,
    pub volume: gst::Element,
    pub target_vol: f64,
    pub deferred_seek: bool,
}

impl AudioEngine {
    /// Transitions the pipeline to `Paused` and attempts to seek to `pos` within `timeout`.
    /// Returns `Ok(true)` if the seek completed synchronously, or `Ok(false)` if preroll has not
    /// completed yet so the caller can keep `pending_seek` for `MessageView::AsyncDone`.
    pub(super) fn preroll_and_seek_unlocked(
        pipeline: &gst::Pipeline,
        pos: Duration,
        timeout: Duration,
    ) -> Result<bool, AudioEngineError> {
        pipeline.set_state(gst::State::Paused)?;
        let (state_res, current, pending) =
            pipeline.state(gst::ClockTime::from_mseconds(timeout.as_millis() as u64));
        debug!(
            "Preroll before initial seek {:?}: {:?} (current={:?}, pending={:?})",
            pos, state_res, current, pending
        );
        let position_ns = gst::ClockTime::from_nseconds(pos.as_nanos() as u64);
        if let Err(err) = pipeline.seek_simple(
            gst::SeekFlags::FLUSH | gst::SeekFlags::KEY_UNIT,
            position_ns,
        ) {
            debug!(
                "Initial seek to {:?} deferred until preroll AsyncDone: {:?}",
                pos, err
            );
            return Ok(false);
        }
        let _ = pipeline.state(gst::ClockTime::from_mseconds(1000));
        Ok(true)
    }

    /// Ensures a URI is loaded (from the active queue item if needed) and applies any deferred
    /// initial seek silently in `State::Paused` before transitioning the sink to `Playing`.
    pub(super) fn prepare_for_playback(
        &self,
        initial_volume_zero: bool,
    ) -> Result<Option<PreparedPlayback>, AudioEngineError> {
        let (uri_to_load, deferred_seek) = {
            let mut inner = self.inner.lock_safe();
            if inner.current_uri.is_none() {
                (
                    self.queue
                        .lock_safe()
                        .current_item()
                        .map(|it| it.uri.clone()),
                    inner.pending_seek.take(),
                )
            } else {
                (None, None)
            }
        };

        if let Some(uri) = uri_to_load {
            self.load_uri(&uri)?;
            if let Some(pos) = deferred_seek {
                let mut inner = self.inner.lock_safe();
                inner.pending_seek = Some(pos);
                inner.base_media_pos = pos;
                inner.base_sink_pts = pos;
            }
        }

        let (pipeline, pending_seek, start_source_gen) = {
            let mut inner = self.inner.lock_safe();
            if inner.current_uri.is_none() {
                return Ok(None);
            }
            (
                inner.pipeline.clone(),
                inner.pending_seek.take(),
                inner.source_gen,
            )
        };

        // A device unplugged (or plugged back in) since the last stream is picked up here.
        if pipeline.current_state() == gst::State::Null {
            self.apply_output_target(&self.output_elements().1);
        }

        let mut is_deferred = false;
        if let Some(pos) = pending_seek {
            if Self::preroll_and_seek_unlocked(&pipeline, pos, Duration::from_millis(1500))? {
                let mut inner = self.inner.lock_safe();
                if inner.source_gen == start_source_gen {
                    inner.base_media_pos = pos;
                    inner.base_sink_pts = pos;
                    inner.deferred_seek_muted = false;
                    inner.deferred_seek_started_at = None;
                }
            } else {
                let mut inner = self.inner.lock_safe();
                if inner.source_gen == start_source_gen {
                    // Keep the seek target and stay muted until `MessageView::AsyncDone`.
                    inner.pending_seek = Some(pos);
                    inner.base_media_pos = pos;
                    inner.base_sink_pts = pos;
                    inner.deferred_seek_muted = true;
                    inner.deferred_seek_started_at = Some(Instant::now());
                    is_deferred = true;
                }
            }
        }

        let target_vol = self.fade_level();
        let mut inner = self.inner.lock_safe();
        if inner.current_uri.is_none() {
            return Ok(None);
        }
        let muted = initial_volume_zero || inner.deferred_seek_muted || is_deferred;
        inner
            .volume
            .set_property("volume", if muted { 0.0f64 } else { target_vol });
        inner.state = PlaybackState::Playing;
        Ok(Some(PreparedPlayback {
            pipeline: inner.pipeline.clone(),
            volume: inner.volume.clone(),
            target_vol,
            deferred_seek: inner.deferred_seek_muted,
        }))
    }

    /// Starts or resumes playback.
    pub fn play(&self) -> Result<(), AudioEngineError> {
        let current_gen = self.bump_fade_generation();
        let Some(prep) = self.prepare_for_playback(false)? else {
            debug!("No file loaded and no active track in the queue; skipping play");
            return Ok(());
        };
        prep.pipeline.set_state(gst::State::Playing)?;
        if !prep.deferred_seek && self.fade_generation.load(Ordering::SeqCst) == current_gen {
            prep.volume.set_property("volume", self.fade_level());
            debug!(
                "Pipeline state changed to Playing (volume: {:.2})",
                self.volume()
            );
        }
        Ok(())
    }

    /// Resumes playback with an optional micro fade-in (about 30 ms).
    pub fn play_with_fade(&self, fade: bool) -> Result<(), AudioEngineError> {
        if !fade {
            return self.play();
        }

        let current_gen = self.bump_fade_generation();
        let Some(prep) = self.prepare_for_playback(true)? else {
            debug!("No file loaded and no active track in the queue; skipping play_with_fade");
            return Ok(());
        };
        let start_source_gen = self.source_gen.load(Ordering::SeqCst);

        // Change the pipeline state outside the `inner` mutex
        prep.pipeline.set_state(gst::State::Playing)?;

        if prep.deferred_seek {
            return Ok(());
        }

        let steps = 4;
        for i in 1..=steps {
            if self.fade_generation.load(Ordering::SeqCst) != current_gen
                || self.source_gen.load(Ordering::SeqCst) != start_source_gen
            {
                return Ok(());
            }
            let factor = (i as f64) / (steps as f64);
            prep.volume.set_property("volume", prep.target_vol * factor);
            std::thread::sleep(Duration::from_millis(8));
        }
        if self.fade_generation.load(Ordering::SeqCst) == current_gen
            && self.source_gen.load(Ordering::SeqCst) == start_source_gen
        {
            prep.volume.set_property("volume", self.fade_level());
        }

        debug!("Pipeline state changed to Playing with a micro fade-in");
        Ok(())
    }

    /// Pauses playback.
    pub fn pause(&self) -> Result<(), AudioEngineError> {
        self.bump_fade_generation();
        let pipeline = {
            let mut inner = self.inner.lock_safe();
            inner.state = PlaybackState::Paused;
            inner.pipeline.clone()
        };
        pipeline.set_state(gst::State::Paused)?;
        debug!("Pipeline state changed to Paused");
        Ok(())
    }

    /// Pauses playback with an optional micro fade-out (about 30 ms).
    pub fn pause_with_fade(&self, fade: bool) -> Result<(), AudioEngineError> {
        if !fade {
            return self.pause();
        }

        let current_gen = self.bump_fade_generation();
        let (pipeline, volume, target_vol, start_source_gen) = {
            let inner = self.inner.lock_safe();
            (
                inner.pipeline.clone(),
                inner.volume.clone(),
                self.fade_level(),
                inner.source_gen,
            )
        };

        let steps = 4;
        for i in (0..steps).rev() {
            if self.source_gen.load(Ordering::SeqCst) != start_source_gen {
                return Ok(());
            }
            if self.fade_generation.load(Ordering::SeqCst) != current_gen {
                break;
            }
            let factor = (i as f64) / (steps as f64);
            volume.set_property("volume", target_vol * factor);
            std::thread::sleep(Duration::from_millis(8));
        }
        if self.source_gen.load(Ordering::SeqCst) != start_source_gen {
            return Ok(());
        }

        pipeline.set_state(gst::State::Paused)?;
        {
            let mut inner = self.inner.lock_safe();
            inner.state = PlaybackState::Paused;
            if !inner.deferred_seek_muted
                && self.fade_generation.load(Ordering::SeqCst) == current_gen
            {
                volume.set_property("volume", self.fade_level());
            }
        }
        debug!("Pipeline state changed to Paused with a micro fade-out");
        Ok(())
    }

    /// Returns the raw position from the playback sink (the audio device clock).
    pub(super) fn query_raw_sink_position(inner: &PipelineInner) -> Option<Duration> {
        let mut q = gst::query::Position::new(gst::Format::Time);
        if inner.pipeline.query(&mut q) {
            match q.result() {
                gst::GenericFormattedValue::Time(Some(t)) => {
                    Some(Duration::from_nanos(t.nseconds()))
                }
                _ => None,
            }
        } else {
            None
        }
    }

    /// Returns the total duration of the loaded file (from the demuxer/decoder).
    pub(super) fn query_raw_duration(inner: &PipelineInner) -> Option<Duration> {
        if let Some(deck) = &inner.deck {
            return deck.current.duration();
        }
        let mut q = gst::query::Duration::new(gst::Format::Time);
        if inner.pipeline.query(&mut q) {
            match q.result() {
                gst::GenericFormattedValue::Time(Some(t)) => {
                    Some(Duration::from_nanos(t.nseconds()))
                }
                _ => None,
            }
        } else {
            None
        }
    }

    /// Returns the cached track duration, querying GStreamer once until invalidated on
    /// `load_uri`/`stop`/`DurationChanged`.
    pub(super) fn duration_locked(inner: &mut PipelineInner) -> Option<Duration> {
        if inner.cached_duration.is_some() {
            return inner.cached_duration;
        }
        let queried = Self::query_raw_duration(inner);
        if queried.is_some() {
            inner.cached_duration = queried;
        }
        queried
    }

    /// Computes the real position in the source file, syncing the timeline with the pipeline and the DSP engine.
    pub(super) fn calculate_media_position(inner: &mut PipelineInner) -> Option<Duration> {
        let sink_pos = Self::query_raw_sink_position(inner).unwrap_or(inner.base_sink_pts);

        // If the sink query returns 0 during preroll/seek and the base position is > 0, keep the base position
        if sink_pos == Duration::ZERO && inner.base_media_pos > Duration::ZERO {
            return if let Some(dur) = Self::duration_locked(inner) {
                Some(inner.base_media_pos.min(dur))
            } else {
                Some(inner.base_media_pos)
            };
        }

        let speed = if inner.dsp_params.is_bypass() {
            1.0
        } else {
            (inner.dsp_params.tempo_ratio * inner.dsp_params.rate_ratio).max(0.01)
        };

        let elapsed_sink = if sink_pos >= inner.base_sink_pts {
            sink_pos - inner.base_sink_pts
        } else {
            Duration::ZERO
        };

        let elapsed_media_nanos = (elapsed_sink.as_nanos() as f64 * speed).round() as u64;
        let pos = inner.base_media_pos + Duration::from_nanos(elapsed_media_nanos);

        if let Some(dur) = Self::duration_locked(inner) {
            Some(pos.min(dur))
        } else {
            Some(pos)
        }
    }

    /// Stops playback and resets the position.
    pub fn stop(&self) -> Result<(), AudioEngineError> {
        self.bump_fade_generation();
        let _source_guard = self.source_lock.lock_safe();
        let (pipeline, unused_reverb) = {
            let mut inner = self.inner.lock_safe();
            inner.state = PlaybackState::Stopped;
            inner.cached_duration = None;
            inner.base_media_pos = Duration::ZERO;
            inner.base_sink_pts = Duration::ZERO;
            inner.pending_seek = None;
            inner.deferred_seek_muted = false;
            inner.deferred_seek_started_at = None;
            inner.source_gen = inner.source_gen.wrapping_add(1);
            self.source_gen.store(inner.source_gen, Ordering::SeqCst);
            (inner.pipeline.clone(), self.unused_reverb(&inner))
        };
        self.close_output(&pipeline)?;
        Self::park_reverb(unused_reverb);
        self.rebuild_deck_unlocked()?;
        self.clear_spectrum_sync();
        debug!("Pipeline state changed to Stopped (Null)");
        Ok(())
    }

    /// Seeks to the given position (an immediate jump).
    /// Seeks to the given position in the current track.
    pub fn seek(&self, position: Duration) -> Result<(), AudioEngineError> {
        self.seek_inner(position, true)
    }

    fn seek_inner(&self, position: Duration, bump_seek_seq: bool) -> Result<(), AudioEngineError> {
        let (pipeline, source_gen) = {
            let mut inner = self.inner.lock_safe();
            if bump_seek_seq {
                inner.seek_seq = inner.seek_seq.wrapping_add(1);
            }
            inner.deferred_seek_muted = false;
            inner.deferred_seek_started_at = None;
            // If no URI is loaded yet or the pipeline is idle (Null),
            // remember the position to apply silently during preroll before playing.
            if inner.current_uri.is_none() || inner.pipeline.current_state() == gst::State::Null {
                inner.base_media_pos = position;
                inner.base_sink_pts = position;
                inner.pending_seek = if position.is_zero() {
                    None
                } else {
                    Some(position)
                };
                debug!(
                    "Stored the initial seek position while idle: {:?}",
                    position
                );
                return Ok(());
            }
            // Still starting: the decoder is not connected yet, so a seek now would fail, and a
            // mixer left half-way through it never plays again. It is applied when the pipeline
            // reports it is ready (`AsyncDone`), and stays muted until then.
            if is_starting(&inner.pipeline) {
                // Otherwise a fade-in under way would unmute before the seek has landed.
                self.bump_fade_generation();
                inner.volume.set_property("volume", 0.0f64);
                inner.base_media_pos = position;
                inner.base_sink_pts = position;
                inner.pending_seek = Some(position);
                inner.deferred_seek_muted = true;
                inner.deferred_seek_started_at = Some(Instant::now());
                debug!("Seek to {position:?} waits for the pipeline to start");
                return Ok(());
            }
            (inner.pipeline.clone(), inner.source_gen)
        };
        // Held over the check and the seek, so the ticker cannot start an overlap or add a track
        // to the mixer in between.
        let source_guard = self.source_lock.lock_safe();
        if self.needs_restart_to_seek() {
            return self.restart_at_unlocked(position);
        }
        self.reset_mixer_for_seek_unlocked();
        clear_state_failure(&pipeline);

        let position_ns = gst::ClockTime::from_nseconds(position.as_nanos() as u64);
        let seek_res = pipeline.seek_simple(
            gst::SeekFlags::FLUSH | gst::SeekFlags::KEY_UNIT,
            position_ns,
        );
        drop(source_guard);

        let mut inner = self.inner.lock_safe();
        if inner.source_gen != source_gen {
            return Ok(());
        }
        if let Err(err) = seek_res {
            debug!(
                "seek_simple warning (e.g. preroll not ready yet): {:?}",
                err
            );
            inner.pending_seek = if position.is_zero() {
                None
            } else {
                Some(position)
            };
        } else {
            inner.pending_seek = None;
        }
        inner.base_media_pos = position;
        inner.base_sink_pts = position;
        debug!("Seeked to {:?}", position);
        Ok(())
    }

    /// Seeks to the given position with an optional soft micro fade out/in.
    pub fn seek_with_fade(&self, position: Duration, fade: bool) -> Result<(), AudioEngineError> {
        if !fade {
            return self.seek(position);
        }

        let fade_gen = self.bump_fade_generation();
        let (is_playing, target_vol, current_seq, start_source_gen) = {
            let mut inner = self.inner.lock_safe();
            inner.seek_seq = inner.seek_seq.wrapping_add(1);
            let is_playing = inner.state == PlaybackState::Playing;
            (
                is_playing,
                self.fade_level(),
                inner.seek_seq,
                inner.source_gen,
            )
        };

        if !is_playing || target_vol <= 0.001 {
            return self.seek_inner(position, false);
        }

        let step_delay = Duration::from_millis(8);

        // 1. Gentle micro fade-out (4 steps of 8 ms = 32 ms)
        let fade_out_steps = 4;
        for i in (0..fade_out_steps).rev() {
            let factor = (i as f64) / (fade_out_steps as f64);
            let curve = factor * factor; // Natural quadratic fade curve
            {
                let inner = self.inner.lock_safe();
                if inner.seek_seq != current_seq
                    || inner.source_gen != start_source_gen
                    || inner.state != PlaybackState::Playing
                {
                    return Ok(());
                }
                if self.fade_generation.load(Ordering::SeqCst) != fade_gen {
                    break;
                }
                inner.volume.set_property("volume", target_vol * curve);
            }
            std::thread::sleep(step_delay);
        }

        {
            let inner = self.inner.lock_safe();
            if inner.seek_seq != current_seq
                || inner.source_gen != start_source_gen
                || inner.state != PlaybackState::Playing
            {
                return Ok(());
            }
            if self.fade_generation.load(Ordering::SeqCst) == fade_gen {
                inner.volume.set_property("volume", 0.0f64);
            }
        }

        // 2. The actual seek in the GStreamer pipeline
        self.seek_inner(position, false)?;

        // 3. Short buffer settling after the seek (10 ms)
        std::thread::sleep(Duration::from_millis(10));

        // 4. Smooth volume return (6 steps of 8 ms = 48 ms)
        let fade_in_steps = 6;
        for i in 1..=fade_in_steps {
            let factor = (i as f64) / (fade_in_steps as f64);
            let curve = (factor * std::f64::consts::FRAC_PI_2).sin(); // Smooth sine ramp-in
            {
                let inner = self.inner.lock_safe();
                if inner.seek_seq != current_seq
                    || inner.source_gen != start_source_gen
                    || inner.state != PlaybackState::Playing
                    || self.fade_generation.load(Ordering::SeqCst) != fade_gen
                {
                    return Ok(());
                }
                inner
                    .volume
                    .set_property("volume", self.fade_level() * curve);
            }
            std::thread::sleep(step_delay);
        }

        // 5. Finally make sure the volume is back at the user's setting
        {
            let inner = self.inner.lock_safe();
            if inner.seek_seq == current_seq
                && inner.source_gen == start_source_gen
                && inner.state == PlaybackState::Playing
                && self.fade_generation.load(Ordering::SeqCst) == fade_gen
            {
                inner.volume.set_property("volume", self.fade_level());
            }
        }

        Ok(())
    }

    /// Returns the current playback position on the source file's timeline (accounting for DSP).
    pub fn position(&self) -> Option<Duration> {
        let mut inner = self.inner.lock_safe();
        Self::calculate_media_position(&mut inner)
    }

    /// Returns the total duration of the loaded track.
    pub fn duration(&self) -> Option<Duration> {
        let mut inner = self.inner.lock_safe();
        Self::duration_locked(&mut inner)
    }

    /// Returns the current player state.
    pub fn state(&self) -> PlaybackState {
        let inner = self.inner.lock_safe();
        inner.state
    }
}

/// Whether the pipeline is on its way up and has not prerolled yet.
fn is_starting(pipeline: &gst::Pipeline) -> bool {
    let (_, current, pending) = pipeline.state(gst::ClockTime::ZERO);
    current == gst::State::Ready && pending != gst::State::VoidPending
}

/// A decoder that fails marks the whole pipeline as failed, even if it was only the prepared track
/// and has been dropped since. A failed pipeline never resumes after a flushing seek; asking for the
/// state it is already in clears the mark.
fn clear_state_failure(pipeline: &gst::Pipeline) {
    let (result, current, _) = pipeline.state(gst::ClockTime::ZERO);
    if result.is_ok() {
        return;
    }
    if let Err(err) = pipeline.set_state(current) {
        warn!("Could not reset the pipeline after a failed track: {err}");
    }
}
