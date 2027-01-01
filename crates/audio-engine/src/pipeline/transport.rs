//! Playback control: play/pause/stop, seeking and position.

use super::fades::{FadeToken, MICRO_FADE, SILENT_LEVEL};
use super::*;

/// How long the pipeline may take to preroll before a seek is left to `MessageView::AsyncDone`.
const PREROLL_TIMEOUT: gst::ClockTime = gst::ClockTime::from_mseconds(1500);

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
    /// Prerolls the pipeline and moves the source loaded now to `pos`, silently. `false` when it is
    /// not ready yet: the seek then waits, muted, for `MessageView::AsyncDone`.
    pub(super) fn preroll_at(&self, pos: Duration) -> Result<bool, AudioEngineError> {
        let pipeline = &self.graph.pipeline;
        let source_gen = self.source_gen.load(Ordering::SeqCst);
        pipeline.set_state(gst::State::Paused)?;
        let preroll = pipeline.state(PREROLL_TIMEOUT);
        debug!("Preroll before initial seek {pos:?}: {preroll:?}");
        let seeked = elements::flush_seek(pipeline, pos);
        if let Err(err) = &seeked {
            debug!("Initial seek to {pos:?} deferred until preroll AsyncDone: {err:?}");
        } else {
            let _ = pipeline.state(gst::ClockTime::from_mseconds(1000));
        }

        let mut inner = self.inner.lock_safe();
        if self.source_gen.load(Ordering::SeqCst) == source_gen {
            if seeked.is_ok() {
                inner.transport.rebase(pos, pos);
                inner.transport.pending_seek = None;
                inner.transport.muted_for_seek_since = None;
            } else {
                inner.transport.defer_seek(pos);
            }
        }
        Ok(seeked.is_ok())
    }

    /// Starts playback for the fade `fade_gen`, at the user's volume or `silent`. Ensures a URI is
    /// loaded (from the active queue item if needed) and applies any stored initial seek silently in
    /// `State::Paused` before transitioning the sink to `Playing`.
    ///
    /// `None` when the volume is not the caller's to move: nothing was started, or the output stays
    /// muted until a seek has landed.
    pub(super) fn start_pipeline(
        &self,
        fade_gen: u64,
        silent: bool,
    ) -> Result<Option<FadeToken>, AudioEngineError> {
        let to_load = {
            let mut inner = self.inner.lock_safe();
            let item = match inner.source.current_uri {
                Some(_) => None,
                None => self.current_item(),
            };
            item.map(|item| (item.uri, inner.transport.pending_seek.take()))
        };
        if let Some((uri, resume_at)) = to_load
            && !self.load_for_playback(&uri, resume_at)?
        {
            return Ok(None);
        }

        let pending_seek = {
            let mut inner = self.inner.lock_safe();
            if inner.source.current_uri.is_none() {
                debug!("No file loaded and no active track in the queue; nothing to play");
                return Ok(None);
            }
            inner.transport.pending_seek.take()
        };
        // A device unplugged (or plugged back in) since the last stream is picked up here.
        if self.graph.pipeline.current_state() == gst::State::Null {
            self.apply_output_target();
        }
        if let Some(pos) = pending_seek {
            self.preroll_at(pos)?;
        }

        let is_muted = {
            let mut inner = self.inner.lock_safe();
            if inner.source.current_uri.is_none() {
                return Ok(None);
            }
            let is_muted = inner.transport.muted_for_seek_since.is_some();
            self.set_fade_level(if silent || is_muted {
                0.0
            } else {
                self.fade_level()
            });
            inner.transport.state = PlaybackState::Playing;
            is_muted
        };
        let token = self.fade_token(fade_gen);
        // Outside the `inner` mutex: opening the output can take a while.
        self.graph.pipeline.set_state(gst::State::Playing)?;
        Ok((!is_muted).then_some(token))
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
            inner.transport.rebase(pos, pos);
        }
        loaded?;
        let Some(held) = held else {
            return Ok(true);
        };
        inner.transport.state = held;
        // The load may have cut short the fade-out of the pause.
        self.set_fade_level(self.fade_level());
        info!("The track is loaded but not started: the player is {held:?}");
        Ok(false)
    }

    /// Starts or resumes playback.
    pub fn play(&self) -> Result<(), AudioEngineError> {
        self.holds.lift();
        self.start_playing()
    }

    fn start_playing(&self) -> Result<(), AudioEngineError> {
        let fade_gen = self.bump_fade_generation();
        if let Some(token) = self.start_pipeline(fade_gen, false)?
            && token.is_current()
        {
            self.set_fade_level(self.fade_level());
            debug!("Playing (volume: {:.2})", self.volume());
        }
        Ok(())
    }

    /// How long the next track fades in when it could not be joined to the one before.
    pub(super) fn fade_in_after_move(&self) -> Duration {
        if self.volume() <= SILENT_LEVEL {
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
        self.set_fade_level(self.fade_level());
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
        self.set_fade_level(self.fade_level());
        info!("The next track is loaded but not started: the player is {held:?}");
        true
    }

    /// Resumes playback with an optional micro fade-in (about 30 ms).
    pub fn play_with_fade(&self, fade: bool) -> Result<(), AudioEngineError> {
        if !fade {
            return self.play();
        }

        self.holds.lift();
        let fade_gen = self.bump_fade_generation();
        let Some(token) = self.start_pipeline(fade_gen, true)? else {
            return Ok(());
        };
        let target_level = self.fade_level();
        MICRO_FADE.run(|t| {
            if token.is_current() {
                self.set_fade_level(target_level * t);
            }
            token.is_current()
        });
        if token.is_current() {
            self.set_fade_level(self.fade_level());
            debug!("Playing after a micro fade-in");
        }
        Ok(())
    }

    /// Pauses playback.
    pub fn pause(&self) -> Result<(), AudioEngineError> {
        self.holds.hold(PlaybackState::Paused);
        self.bump_fade_generation();
        self.inner.lock_safe().transport.state = PlaybackState::Paused;
        self.graph.pipeline.set_state(gst::State::Paused)?;
        debug!("Pipeline state changed to Paused");
        Ok(())
    }

    /// Pauses playback with an optional micro fade-out (about 30 ms).
    pub fn pause_with_fade(&self, fade: bool) -> Result<(), AudioEngineError> {
        if !fade {
            return self.pause();
        }

        self.holds.hold(PlaybackState::Paused);
        let fade_gen = self.bump_fade_generation();
        let token = self.fade_token(fade_gen);
        let source_gen = self.source_gen.load(Ordering::SeqCst);
        let start_level = self.fade_level();
        MICRO_FADE.run(|t| {
            if token.is_current() {
                self.set_fade_level(start_level * (1.0 - t));
            }
            token.is_current()
        });
        let source_changed = self.source_gen.load(Ordering::SeqCst) != source_gen;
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

        self.graph.pipeline.set_state(gst::State::Paused)?;
        {
            let mut inner = self.inner.lock_safe();
            inner.transport.state = PlaybackState::Paused;
            if inner.transport.muted_for_seek_since.is_none()
                && self.fade_generation.load(Ordering::SeqCst) == fade_gen
            {
                self.set_fade_level(self.fade_level());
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
        let unloaded = {
            let mut inner = self.inner.lock_safe();
            self.end_source(&mut inner);
            unload.then(|| inner.source.unload())
        };
        self.close_output()?;
        match unloaded {
            Some(unloaded) => unloaded.remove(),
            None => self.rebuild_deck_unlocked()?,
        }
        debug!("Pipeline state changed to Stopped (Null)");
        Ok(())
    }

    /// Nothing plays any more. Whatever still works on the source that did sees that it is over.
    pub(super) fn end_source(&self, inner: &mut PipelineInner) {
        inner.transport.reset();
        self.source_gen.fetch_add(1, Ordering::SeqCst);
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
        self.inner.lock_safe().transport.state
    }
}

/// Whether the pipeline is on its way up and has not prerolled yet.
pub(super) fn is_starting(pipeline: &gst::Pipeline) -> bool {
    let (_, current, pending) = pipeline.state(gst::ClockTime::ZERO);
    current == gst::State::Ready && pending != gst::State::VoidPending
}
