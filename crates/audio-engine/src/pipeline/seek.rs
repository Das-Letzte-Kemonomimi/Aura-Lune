//! Seeking, and where playback is on the track.

use super::fades::{MICRO_FADE, SEEK_RETURN};
use super::transport::is_starting;
use super::*;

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

impl AudioEngine {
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
        if let Some(deck) = &inner.source.deck {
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
        if inner.transport.cached_duration.is_some() {
            return inner.transport.cached_duration;
        }
        let queried = Self::query_raw_duration(inner);
        if queried.is_some() {
            inner.transport.cached_duration = queried;
        }
        queried
    }

    /// Computes the real position in the source file, syncing the timeline with the pipeline and the DSP engine.
    pub(super) fn calculate_media_position(inner: &mut PipelineInner) -> Option<Duration> {
        let sink_pos =
            Self::query_raw_sink_position(inner).unwrap_or(inner.transport.base_sink_pts);

        // If the sink query returns 0 during preroll/seek and the base position is > 0, keep the base position
        if sink_pos == Duration::ZERO && inner.transport.base_media_pos > Duration::ZERO {
            return if let Some(dur) = Self::duration_locked(inner) {
                Some(inner.transport.base_media_pos.min(dur))
            } else {
                Some(inner.transport.base_media_pos)
            };
        }

        let speed = if inner.dsp_params.is_bypass() {
            1.0
        } else {
            (inner.dsp_params.tempo_ratio * inner.dsp_params.rate_ratio).max(0.01)
        };

        let elapsed_sink = if sink_pos >= inner.transport.base_sink_pts {
            sink_pos - inner.transport.base_sink_pts
        } else {
            Duration::ZERO
        };

        let elapsed_media_nanos = (elapsed_sink.as_nanos() as f64 * speed).round() as u64;
        let pos = inner.transport.base_media_pos + Duration::from_nanos(elapsed_media_nanos);

        if let Some(dur) = Self::duration_locked(inner) {
            Some(pos.min(dur))
        } else {
            Some(pos)
        }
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
                inner.transport.seek_seq = inner.transport.seek_seq.wrapping_add(1);
            }
            inner.transport.deferred_seek_muted = false;
            inner.transport.deferred_seek_started_at = None;
            // If no URI is loaded yet or the pipeline is idle (Null),
            // remember the position to apply silently during preroll before playing.
            if inner.source.current_uri.is_none()
                || inner.pipeline.current_state() == gst::State::Null
            {
                inner.transport.base_media_pos = position;
                inner.transport.base_sink_pts = position;
                inner.transport.pending_seek = if position.is_zero() {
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
                inner.transport.base_media_pos = position;
                inner.transport.base_sink_pts = position;
                inner.transport.pending_seek = Some(position);
                inner.transport.deferred_seek_muted = true;
                inner.transport.deferred_seek_started_at = Some(Instant::now());
                debug!("Seek to {position:?} waits for the pipeline to start");
                return Ok(());
            }
            (inner.pipeline.clone(), inner.transport.source_gen)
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
        if inner.transport.source_gen != source_gen {
            return Ok(());
        }
        if let Err(err) = seek_res {
            debug!(
                "seek_simple warning (e.g. preroll not ready yet): {:?}",
                err
            );
            inner.transport.pending_seek = if position.is_zero() {
                None
            } else {
                Some(position)
            };
        } else {
            inner.transport.pending_seek = None;
        }
        inner.transport.base_media_pos = position;
        inner.transport.base_sink_pts = position;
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
            inner.transport.seek_seq = inner.transport.seek_seq.wrapping_add(1);
            let is_playing = inner.transport.state == PlaybackState::Playing;
            (
                is_playing,
                self.fade_level(),
                inner.transport.seek_seq,
                inner.transport.source_gen,
            )
        };

        if !is_playing || target_vol <= 0.001 {
            return self.seek_inner(position, false);
        }

        let is_same_seek = |inner: &PipelineInner| {
            inner.transport.seek_seq == current_seq
                && inner.transport.source_gen == start_source_gen
                && inner.transport.state == PlaybackState::Playing
        };
        let owns_fade = || self.fade_generation.load(Ordering::SeqCst) == fade_gen;

        // 1. Gentle micro fade-out
        MICRO_FADE.run(|t| {
            let inner = self.inner.lock_safe();
            if !is_same_seek(&inner) || !owns_fade() {
                return false;
            }
            let curve = (1.0 - t).powi(2); // Natural quadratic fade curve
            inner.volume.set_property("volume", target_vol * curve);
            true
        });
        {
            let inner = self.inner.lock_safe();
            if !is_same_seek(&inner) {
                return Ok(());
            }
            if owns_fade() {
                inner.volume.set_property("volume", 0.0f64);
            }
        }

        // 2. The actual seek in the GStreamer pipeline
        self.seek_inner(position, false)?;

        // 3. Short buffer settling after the seek (10 ms)
        std::thread::sleep(Duration::from_millis(10));

        // 4. Smooth volume return
        SEEK_RETURN.run(|t| {
            let inner = self.inner.lock_safe();
            if !is_same_seek(&inner) || !owns_fade() {
                return false;
            }
            let curve = (t * std::f64::consts::FRAC_PI_2).sin(); // Smooth sine ramp-in
            inner
                .volume
                .set_property("volume", self.fade_level() * curve);
            true
        });

        // 5. Finally make sure the volume is back at the user's setting
        let inner = self.inner.lock_safe();
        if is_same_seek(&inner) && owns_fade() {
            inner.volume.set_property("volume", self.fade_level());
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
}
