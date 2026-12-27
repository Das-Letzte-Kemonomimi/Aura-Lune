//! Playback control: play/pause/stop, seeking and position.

use super::fades::MICRO_FADE;
use super::*;

pub(super) struct PreparedPlayback {
    pub pipeline: gst::Pipeline,
    pub volume: gst::Element,
    pub target_vol: f64,
    pub deferred_seek: bool,
}

#[derive(Default)]
struct HoldState {
    /// Counts the pauses and stops.
    count: u64,
    /// What the last of them asked for, until the listener plays or picks something.
    held: Option<PlaybackState>,
    /// `count` when the automatic change of track under way began.
    count_at_move: u64,
}

/// Remembers a Pause or Stop pressed while an automatic change of track is under way. Its load can
/// take as long as the network does, and must not start playing over it.
#[derive(Default)]
pub(super) struct Holds(Mutex<HoldState>);

impl Holds {
    fn hold(&self, state: PlaybackState) {
        let mut holds = self.0.lock_safe();
        holds.count = holds.count.wrapping_add(1);
        holds.held = Some(state);
    }

    /// The listener wants to hear something: nothing pressed before counts any more.
    pub(super) fn lift(&self) {
        self.0.lock_safe().held = None;
    }

    /// What the listener asked for last, `None` for playing something.
    fn last(&self) -> Option<PlaybackState> {
        self.0.lock_safe().held
    }

    /// A track ended, and what follows is about to be worked out. `is_paused`: a pause came
    /// between the end of the track and this moment, so it counts as pressed during the change.
    pub(super) fn begin_move(&self, is_paused: bool) {
        let mut holds = self.0.lock_safe();
        holds.count_at_move = holds.count.wrapping_sub(u64::from(is_paused));
    }

    /// `Paused` or `Stopped` when the listener asked for that since [`Self::begin_move`].
    pub(super) fn held_during_move(&self) -> Option<PlaybackState> {
        let holds = self.0.lock_safe();
        holds.held.filter(|_| holds.count != holds.count_at_move)
    }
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

        if let Some(uri) = uri_to_load
            && !self.load_for_playback(&uri, deferred_seek)?
        {
            return Ok(None);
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

    /// Loads `uri` for a Play that found nothing loaded, to start at `resume_at`. `false` when it
    /// must not start: another song was opened meanwhile, or Pause or Stop was pressed.
    fn load_for_playback(
        &self,
        uri: &str,
        resume_at: Option<Duration>,
    ) -> Result<bool, AudioEngineError> {
        let own_load = self.load_generation.load(Ordering::SeqCst) + 1;
        let loaded = self.load_uri_checked(uri);
        let mut inner = self.inner.lock_safe();
        if matches!(loaded, Ok(false)) || self.load_generation.load(Ordering::SeqCst) != own_load {
            info!("Play gives way to a song opened while it was loading");
            return Ok(false);
        }
        let held = self.holds.last();
        // Also after a failure: the next Play tries again from the same place. Stop forgets it.
        if let Some(pos) = resume_at
            && held != Some(PlaybackState::Stopped)
        {
            inner.transport.pending_seek = Some(pos);
            inner.transport.base_media_pos = pos;
            inner.transport.base_sink_pts = pos;
        }
        loaded?;
        let Some(held) = held else {
            return Ok(true);
        };
        inner.transport.state = held;
        // The load may have cut short the fade-out of the pause.
        inner.volume.set_property("volume", self.fade_level());
        info!("The track is loaded but not started: the player is {held:?}");
        Ok(false)
    }

    /// Starts or resumes playback.
    pub fn play(&self) -> Result<(), AudioEngineError> {
        self.holds.lift();
        self.start_playing()
    }

    fn start_playing(&self) -> Result<(), AudioEngineError> {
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

    /// How long the next track fades in when it could not be joined to the one before.
    pub(super) fn fade_in_after_move(&self) -> Duration {
        if self.volume() <= 0.001 {
            return Duration::ZERO;
        }
        Duration::from_millis(self.crossfade_duration_ms() / 2)
    }

    /// Starts the track that an automatic change has loaded, faded in over `fade_in`. After a
    /// Pause or Stop pressed meanwhile it only stays loaded, and the result is `false`.
    pub(super) fn start_after_move(&self, fade_in: Duration) -> Result<bool, AudioEngineError> {
        if self.leave_loaded_if_held() {
            return Ok(false);
        }
        if fade_in.is_zero() {
            self.start_playing()?;
        } else {
            self.play_with_fade_duration(fade_in)?;
        }
        // Opening the output takes a moment too: a Pause or Stop pressed then may have been undone.
        match self.holds.held_during_move() {
            None => return Ok(true),
            Some(PlaybackState::Stopped) => self.stop()?,
            Some(_) => self.pause()?,
        }
        self.volume_element
            .set_property("volume", self.fade_level());
        Ok(false)
    }

    /// The output stays closed until Play, as for a session restored at startup.
    fn leave_loaded_if_held(&self) -> bool {
        // Read under the lock, so a Play pressed right now sets its own state after this one.
        let mut inner = self.inner.lock_safe();
        let Some(held) = self.holds.held_during_move() else {
            return false;
        };
        inner.transport.state = held;
        // The load may have cut short the fade-out of the pause.
        inner.volume.set_property("volume", self.fade_level());
        info!("The next track is loaded but not started: the player is {held:?}");
        true
    }

    /// Resumes playback with an optional micro fade-in (about 30 ms).
    pub fn play_with_fade(&self, fade: bool) -> Result<(), AudioEngineError> {
        if !fade {
            return self.play();
        }

        self.holds.lift();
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
        self.holds.hold(PlaybackState::Paused);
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

        self.holds.hold(PlaybackState::Paused);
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
        let source_changed = self.source_gen.load(Ordering::SeqCst) != start_source_gen;
        // The listener has picked another song, or pressed Play or Stop since.
        if self.holds.last() != Some(PlaybackState::Paused) {
            return Ok(());
        }
        // The next track is loading, and stays paused when that is done.
        if source_changed && self.is_changing_track() {
            self.holds.hold(PlaybackState::Paused);
            return Ok(());
        }

        let _source_guard = self.source_lock.lock_safe();
        // Re-check after acquiring `source_lock`: `stop()` sets `Stopped` before taking the lock
        // and `play()` lifts the hold.
        if self.holds.last() != Some(PlaybackState::Paused) {
            return Ok(());
        }
        // Again, for a track that ended during the fade.
        self.holds.hold(PlaybackState::Paused);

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
        self.stop_source(false)
    }

    /// Stops playback and forgets the loaded track. For an automatic change of track that gave up:
    /// the queue is on a track that could not be loaded, so the next Play has to load from the
    /// queue, and must not start the track that ended under the name of another.
    pub(super) fn stop_unloaded(&self) -> Result<(), AudioEngineError> {
        self.stop_source(true)
    }

    fn stop_source(&self, unload: bool) -> Result<(), AudioEngineError> {
        self.holds.hold(PlaybackState::Stopped);
        self.bump_fade_generation();
        let _source_guard = self.source_lock.lock_safe();
        let (pipeline, unused_reverb, unloaded) = {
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
            let unloaded = unload.then(|| {
                inner.source.current_uri = None;
                (
                    inner.source.deck.take(),
                    inner.source.stem_mixer_elements.take(),
                )
            });
            (inner.pipeline.clone(), self.unused_reverb(&inner), unloaded)
        };
        self.close_output(&pipeline)?;
        Self::park_reverb(unused_reverb);
        let Some((deck, stems)) = unloaded else {
            self.rebuild_deck_unlocked()?;
            debug!("Pipeline state changed to Stopped (Null)");
            return Ok(());
        };
        if let Some(deck) = deck {
            deck.remove(&pipeline);
        }
        if let Some(stems) = stems {
            stems.remove(&pipeline);
        }
        debug!("Pipeline state changed to Stopped (Null), nothing loaded");
        Ok(())
    }

    /// Whether the listener hears something or is about to: the player plays, or it loads a track
    /// that starts by itself. A play/pause key pauses in both cases, and the pause is kept until
    /// the track is loaded (see [`Holds`]).
    ///
    /// A track the listener picked does not count while it loads: it starts whatever is pressed.
    pub fn is_playing_or_starting(&self) -> bool {
        if self.state() == PlaybackState::Playing {
            return true;
        }
        self.manual_switches.load(Ordering::SeqCst) == 0
            && self.loading_gen.load(Ordering::SeqCst) != 0
            && self.holds.last().is_none()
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
