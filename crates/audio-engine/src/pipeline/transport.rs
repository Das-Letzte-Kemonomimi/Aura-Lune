//! Playback control: play/pause/stop, seeking and position.

use super::fades::MICRO_FADE;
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
            if inner.source.current_uri.is_none() {
                (
                    self.queue
                        .lock_safe()
                        .current_item()
                        .map(|it| it.uri.clone()),
                    inner.transport.pending_seek.take(),
                )
            } else {
                (None, None)
            }
        };

        if let Some(uri) = uri_to_load {
            self.load_uri(&uri)?;
            if let Some(pos) = deferred_seek {
                let mut inner = self.inner.lock_safe();
                inner.transport.pending_seek = Some(pos);
                inner.transport.base_media_pos = pos;
                inner.transport.base_sink_pts = pos;
            }
        }

        let (pipeline, pending_seek, start_source_gen) = {
            let mut inner = self.inner.lock_safe();
            if inner.source.current_uri.is_none() {
                return Ok(None);
            }
            (
                inner.pipeline.clone(),
                inner.transport.pending_seek.take(),
                inner.transport.source_gen,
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
                if inner.transport.source_gen == start_source_gen {
                    inner.transport.base_media_pos = pos;
                    inner.transport.base_sink_pts = pos;
                    inner.transport.deferred_seek_muted = false;
                    inner.transport.deferred_seek_started_at = None;
                }
            } else {
                let mut inner = self.inner.lock_safe();
                if inner.transport.source_gen == start_source_gen {
                    // Keep the seek target and stay muted until `MessageView::AsyncDone`.
                    inner.transport.pending_seek = Some(pos);
                    inner.transport.base_media_pos = pos;
                    inner.transport.base_sink_pts = pos;
                    inner.transport.deferred_seek_muted = true;
                    inner.transport.deferred_seek_started_at = Some(Instant::now());
                    is_deferred = true;
                }
            }
        }

        let target_vol = self.fade_level();
        let mut inner = self.inner.lock_safe();
        if inner.source.current_uri.is_none() {
            return Ok(None);
        }
        let muted = initial_volume_zero || inner.transport.deferred_seek_muted || is_deferred;
        inner
            .volume
            .set_property("volume", if muted { 0.0f64 } else { target_vol });
        inner.transport.state = PlaybackState::Playing;
        Ok(Some(PreparedPlayback {
            pipeline: inner.pipeline.clone(),
            volume: inner.volume.clone(),
            target_vol,
            deferred_seek: inner.transport.deferred_seek_muted,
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
        let token = self.fade_token(current_gen);

        // Change the pipeline state outside the `inner` mutex
        prep.pipeline.set_state(gst::State::Playing)?;

        if prep.deferred_seek {
            return Ok(());
        }

        let finished = MICRO_FADE.run(|t| {
            if !token.is_current() {
                return false;
            }
            prep.volume.set_property("volume", prep.target_vol * t);
            true
        });
        if !finished {
            return Ok(());
        }
        if token.is_current() {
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
            inner.transport.state = PlaybackState::Paused;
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
                inner.transport.source_gen,
            )
        };

        MICRO_FADE.run(|t| {
            if self.source_gen.load(Ordering::SeqCst) != start_source_gen
                || self.fade_generation.load(Ordering::SeqCst) != current_gen
            {
                return false;
            }
            volume.set_property("volume", target_vol * (1.0 - t));
            true
        });
        if self.source_gen.load(Ordering::SeqCst) != start_source_gen {
            return Ok(());
        }

        pipeline.set_state(gst::State::Paused)?;
        {
            let mut inner = self.inner.lock_safe();
            inner.transport.state = PlaybackState::Paused;
            if !inner.transport.deferred_seek_muted
                && self.fade_generation.load(Ordering::SeqCst) == current_gen
            {
                volume.set_property("volume", self.fade_level());
            }
        }
        debug!("Pipeline state changed to Paused with a micro fade-out");
        Ok(())
    }

    /// Stops playback and resets the position.
    pub fn stop(&self) -> Result<(), AudioEngineError> {
        self.bump_fade_generation();
        let _source_guard = self.source_lock.lock_safe();
        let (pipeline, unused_reverb) = {
            let mut inner = self.inner.lock_safe();
            inner.transport.state = PlaybackState::Stopped;
            inner.transport.cached_duration = None;
            inner.transport.base_media_pos = Duration::ZERO;
            inner.transport.base_sink_pts = Duration::ZERO;
            inner.transport.pending_seek = None;
            inner.transport.deferred_seek_muted = false;
            inner.transport.deferred_seek_started_at = None;
            inner.transport.source_gen = inner.transport.source_gen.wrapping_add(1);
            self.source_gen
                .store(inner.transport.source_gen, Ordering::SeqCst);
            (inner.pipeline.clone(), self.unused_reverb(&inner))
        };
        self.close_output(&pipeline)?;
        Self::park_reverb(unused_reverb);
        self.rebuild_deck_unlocked()?;
        self.clear_spectrum_sync();
        debug!("Pipeline state changed to Stopped (Null)");
        Ok(())
    }

    /// Returns the current player state.
    pub fn state(&self) -> PlaybackState {
        let inner = self.inner.lock_safe();
        inner.transport.state
    }
}

/// Whether the pipeline is on its way up and has not prerolled yet.
pub(super) fn is_starting(pipeline: &gst::Pipeline) -> bool {
    let (_, current, pending) = pipeline.state(gst::ClockTime::ZERO);
    current == gst::State::Ready && pending != gst::State::VoidPending
}
