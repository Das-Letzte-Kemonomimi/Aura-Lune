//! Seeking, and where playback is on the track.

use super::fades::{MICRO_FADE, SEEK_RETURN, SILENT_LEVEL, equal_power_in};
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

impl PipelineInner {
    /// The position of the playback sink (the audio device clock).
    pub(super) fn sink_position(&self) -> Option<Duration> {
        let position = self.graph.pipeline.query_position::<gst::ClockTime>();
        position.map(Duration::from)
    }

    /// The length of the track, asked of the decoder once and kept until it changes
    /// (`load_uri`/`stop`/`DurationChanged`).
    pub(super) fn duration(&mut self) -> Option<Duration> {
        if self.transport.cached_duration.is_none() {
            self.transport.cached_duration = match self.source.deck() {
                Some(deck) => deck.current.duration(),
                None => self
                    .graph
                    .pipeline
                    .query_duration::<gst::ClockTime>()
                    .map(Duration::from),
            };
        }
        self.transport.cached_duration
    }

    /// Where playback is in the source file: the output clock counts output time, which differs
    /// from it at another tempo or rate.
    pub(super) fn media_position(&mut self) -> Duration {
        let base = self.transport.base_media_pos;
        let sink_pos = self.sink_position().unwrap_or(self.transport.base_sink_pts);
        // During preroll and seeks the sink reports 0: the track is still at its base position.
        let position = if sink_pos.is_zero() && !base.is_zero() {
            base
        } else {
            let elapsed = sink_pos.saturating_sub(self.transport.base_sink_pts);
            let elapsed_media = elapsed.as_nanos() as f64 * self.dsp_params.speed();
            base + Duration::from_nanos(elapsed_media.round() as u64)
        };
        self.duration()
            .map_or(position, |duration| position.min(duration))
    }

    /// The position and how much of the track is left; `None` while its length is unknown.
    pub(super) fn position_and_rest(&mut self) -> Option<(Duration, Duration)> {
        let duration = self.duration()?;
        let position = self.media_position();
        Some((position, duration.saturating_sub(position)))
    }

    /// Pins the timeline to where playback is now, before its speed changes, so the position does
    /// not jump while a slider moves.
    pub(super) fn rebase_to_now(&mut self) {
        let media = self.media_position();
        let sink = self.sink_position().unwrap_or(self.transport.base_sink_pts);
        self.transport.rebase(media, sink);
    }
}

impl AudioEngine {
    /// Seeks to the given position in the current track (an immediate jump).
    pub fn seek(&self, position: Duration) -> Result<(), AudioEngineError> {
        let mut inner = self.inner.lock_safe();
        inner.transport.seek_seq = inner.transport.seek_seq.wrapping_add(1);
        drop(inner);
        self.seek_inner(position)
    }

    /// [`Self::seek`] without counting as another one: the caller has counted it.
    fn seek_inner(&self, position: Duration) -> Result<(), AudioEngineError> {
        let pipeline = &self.graph.pipeline;
        let stored = (!position.is_zero()).then_some(position);
        let source_gen = {
            let mut inner = self.inner.lock_safe();
            inner.transport.muted_for_seek_since = None;
            // If no URI is loaded yet or the pipeline is idle (Null),
            // remember the position to apply silently during preroll before playing.
            if inner.source.current_uri.is_none() || pipeline.current_state() == gst::State::Null {
                inner.transport.rebase(position, position);
                inner.transport.pending_seek = stored;
                debug!("Stored the initial seek position while idle: {position:?}");
                return Ok(());
            }
            // Still starting: the decoder is not connected yet, so a seek now would fail, and a
            // mixer left half-way through it never plays again. It is applied when the pipeline
            // reports it is ready (`AsyncDone`), and stays muted until then.
            if is_starting(pipeline) {
                // Otherwise a fade-in under way would unmute before the seek has landed.
                self.bump_fade_generation();
                self.set_fade_level(0.0);
                inner.transport.defer_seek(position);
                debug!("Seek to {position:?} waits for the pipeline to start");
                return Ok(());
            }
            self.source_gen.load(Ordering::SeqCst)
        };
        // Held over the check and the seek, so the ticker cannot start an overlap or add a track
        // to the mixer in between.
        let source_guard = self.source_lock.lock_safe();
        if self.needs_restart_to_seek() {
            return self.restart_output_unlocked(Some(position));
        }
        self.reset_mixer_for_seek_unlocked();
        clear_state_failure(pipeline);
        let seeked = elements::flush_seek(pipeline, position);
        drop(source_guard);

        let mut inner = self.inner.lock_safe();
        if self.source_gen.load(Ordering::SeqCst) != source_gen {
            return Ok(());
        }
        if let Err(err) = &seeked {
            debug!("seek_simple warning (e.g. preroll not ready yet): {err:?}");
        }
        inner.transport.pending_seek = if seeked.is_err() { stored } else { None };
        inner.transport.rebase(position, position);
        debug!("Seeked to {position:?}");
        Ok(())
    }

    /// Seeks to the given position with an optional soft micro fade out/in.
    pub fn seek_with_fade(&self, position: Duration, fade: bool) -> Result<(), AudioEngineError> {
        if !fade {
            return self.seek(position);
        }

        let fade_gen = self.bump_fade_generation();
        let start_level = self.fade_level();
        let (is_playing, started) = {
            let mut inner = self.inner.lock_safe();
            inner.transport.seek_seq = inner.transport.seek_seq.wrapping_add(1);
            let is_playing = inner.transport.state == PlaybackState::Playing;
            (is_playing, self.play_point(&inner))
        };
        if !is_playing || start_level <= SILENT_LEVEL {
            return self.seek_inner(position);
        }

        let is_same_seek = |inner: &PipelineInner| {
            self.play_point(inner) == started && inner.transport.state == PlaybackState::Playing
        };
        let owns_fade = || self.fade_generation.load(Ordering::SeqCst) == fade_gen;
        // Checked and set under the lock, so a pause or a new track cannot come in between.
        let set_level = |level: f64| {
            let inner = self.inner.lock_safe();
            let may_set = is_same_seek(&inner) && owns_fade();
            if may_set {
                self.set_fade_level(level);
            }
            may_set
        };

        // 1. Gentle micro fade-out on a natural quadratic curve
        MICRO_FADE.run(|t| set_level(start_level * (1.0 - t).powi(2)));
        if !is_same_seek(&self.inner.lock_safe()) {
            return Ok(());
        }
        set_level(0.0);

        // 2. The actual seek in the GStreamer pipeline
        self.seek_inner(position)?;

        // 3. Short buffer settling after the seek (10 ms)
        std::thread::sleep(Duration::from_millis(10));

        // 4. Smooth volume return, in the end to the user's setting
        SEEK_RETURN.run(|t| set_level(self.fade_level() * equal_power_in(t)));
        set_level(self.fade_level());
        Ok(())
    }

    /// Returns the current playback position on the source file's timeline (accounting for DSP).
    pub fn position(&self) -> Option<Duration> {
        Some(self.inner.lock_safe().media_position())
    }

    /// Returns the total duration of the loaded track.
    pub fn duration(&self) -> Option<Duration> {
        self.inner.lock_safe().duration()
    }

    /// Which track plays and how often the listener has jumped within it.
    pub(super) fn play_point(&self, inner: &PipelineInner) -> PlayPoint {
        (
            self.source_gen.load(Ordering::SeqCst),
            inner.transport.seek_seq,
        )
    }
}
