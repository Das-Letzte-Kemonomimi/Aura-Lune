//! What happens when a track ends or fails.

use super::*;
use crate::pipeline::source::is_remote;
use crate::pipeline::track_switch::MAX_LOAD_ATTEMPTS;

impl AudioEngine {
    /// End of track: handled right here, or left to the host as `PlayerEvent::EosPending` when
    /// [`Self::set_defer_eos`] is on. In that case nothing changes yet.
    pub(crate) fn handle_eos(&self, events: &mut Vec<PlayerEvent>) {
        // A manual Next/Previous is already moving the queue (its fade-out can span the end of the
        // track); advancing here as well would skip a song.
        if self.manual_switches.load(Ordering::SeqCst) > 0 {
            info!("End of track during a manual track switch; the switch owns the queue");
            // The switch may fail and leave this track in place, and it ends only once.
            let mut inner = self.inner.lock_safe();
            inner.transport.deferred_eos = Some(self.play_point(&inner));
            return;
        }
        let deferred = self.defer_eos.load(Ordering::Relaxed);
        if deferred && self.eos_pending.swap(true, Ordering::SeqCst) {
            info!("End of track while the one before it is still pending; ignoring it");
            return;
        }
        self.holds.begin_move(self.state() == PlaybackState::Paused);
        if deferred {
            events.push(PlayerEvent::EosPending(self.eos_ticket()));
        } else {
            self.run_eos(events);
        }
    }

    /// Catches up with the end of a track that came during a track change. If the change went
    /// through or the listener seeked, the track that ended is gone or plays again, and nothing
    /// happens; if the change failed, the track is still loaded and over.
    pub(crate) fn retry_deferred_eos(&self, events: &mut Vec<PlayerEvent>) {
        if self.is_changing_track() {
            return;
        }
        let is_still_ended = {
            let mut inner = self.inner.lock_safe();
            let Some(ended) = inner.transport.deferred_eos.take() else {
                return;
            };
            ended == self.play_point(&inner)
        };
        if is_still_ended {
            info!("The track change failed after the track had ended; moving on from it now");
            self.handle_eos(events);
        }
    }

    fn eos_ticket(&self) -> EosTicket {
        EosTicket {
            load_generation: self.load_generation.load(Ordering::SeqCst),
            ended: self.play_point(&self.inner.lock_safe()),
        }
    }

    /// Does what the end of a track calls for (`PlayerEvent::EosPending`): stops, repeats or loads
    /// the next track. Call it off the ticker thread. Returns the events to handle, none when the
    /// listener has loaded, switched, seeked or stopped since. After a pause the next track is
    /// loaded all the same, and stays paused.
    pub fn finish_eos(&self, ticket: EosTicket) -> Vec<PlayerEvent> {
        // Before the load, not after it: a very short next track can end while this still runs.
        self.eos_pending.store(false, Ordering::SeqCst);
        if self.is_changing_track() || self.eos_ticket() != ticket {
            info!("The end of track was overtaken by a newer load, switch or seek");
            // That load may fail and leave this track in place, and it ends only once.
            let mut inner = self.inner.lock_safe();
            if ticket.ended == self.play_point(&inner) {
                inner.transport.deferred_eos = Some(ticket.ended);
            }
            return Vec::new();
        }
        let mut events = Vec::new();
        self.run_eos(&mut events);
        events
    }

    /// "Stop after current", repeat, or move to the next track.
    fn run_eos(&self, events: &mut Vec<PlayerEvent>) {
        // The "Stop After Current Track" flag (foobar2000 classic) is one-shot.
        if self.stop_after_current.swap(false, Ordering::SeqCst) {
            info!(
                "'Stop After Current Track' is active; stopping the audio pipeline instead of moving to the next track"
            );
            let old = self.state();
            let _ = self.stop();
            events.push(PlayerEvent::StateChanged {
                old,
                new: PlaybackState::Stopped,
            });
            return;
        }

        let (loop_mode, queue_is_empty) = {
            let q = self.queue.lock_safe();
            (q.loop_mode, q.items.is_empty())
        };
        match loop_mode {
            // Global repeat of the current track, wherever it was started from.
            LoopMode::Track => self.replay_current("LoopMode::Track", events),
            // A single track outside the queue with repeat-all on.
            LoopMode::Queue if queue_is_empty => {
                self.replay_current("LoopMode::Queue (single track)", events);
            }
            _ => self.advance_after_eos(events),
        }
    }

    /// Plays the current track again from the start (`PlayerEvent::TrackLooped`).
    pub(super) fn replay_current(&self, reason: &str, events: &mut Vec<PlayerEvent>) {
        // The stem mix has no file that could be loaded again, but it is all still there.
        if self.is_stems_active() {
            info!("{reason}: starting the stem mix over");
            match self.seek(Duration::ZERO) {
                Ok(()) => events.push(PlayerEvent::TrackLooped),
                Err(e) => self.fail(&format!("Failed to repeat the stem mix: {e}"), events),
            }
            return;
        }
        let Some(uri) = self.current_uri() else {
            warn!("{reason} is active, but there is no URI to repeat");
            self.mark_stopped();
            return;
        };
        // A remote track resolves over the network: the host does that, and reports what went wrong
        // (see `finish_replay`).
        if self.defer_eos.load(Ordering::Relaxed) && is_remote(&uri) {
            info!("{reason}: deferring the remote repeat to the background loader");
            self.mark_waiting();
            events.push(PlayerEvent::ReplayPending(uri));
            return;
        }
        info!("{reason}: reloading and replaying the track from the start: {uri}");
        let own_load = self.load_generation.load(Ordering::SeqCst) + 1;
        let loaded = self.load_uri_checked(&uri);
        if matches!(loaded, Ok(false)) || self.is_load_superseded(own_load) {
            info!("{reason}: the repeat was superseded by a newer selection");
            return;
        }
        match loaded.and_then(|_| self.start_after_move(Duration::ZERO)) {
            Ok(true) => events.push(PlayerEvent::TrackLooped),
            Ok(false) => {}
            Err(e) => self.fail(&format!("Failed to repeat track: {e}"), events),
        }
    }

    /// Playback ends here, and the listener is told why.
    fn fail(&self, message: &str, events: &mut Vec<PlayerEvent>) {
        let message = redact_urls(message);
        error!("{message}");
        self.mark_stopped();
        events.push(PlayerEvent::Error(message));
    }

    /// Whether something else has loaded or is switching tracks since the load numbered
    /// `own_load` (see `load_generation`).
    fn is_load_superseded(&self, own_load: u64) -> bool {
        self.manual_switches.load(Ordering::SeqCst) > 0
            || self.load_generation.load(Ordering::SeqCst) != own_load
    }

    /// Automatically moves to the next track in the queue, fading it in if a crossfade is set.
    /// This is the path for tracks that could not be joined to the previous one.
    ///
    /// The queue can lead back to the track that ended, for example when it has only one. That is
    /// a repeat (`PlayerEvent::TrackLooped`): the item stays the same, so nothing else tells the
    /// host that it started over.
    fn advance_after_eos(&self, events: &mut Vec<PlayerEvent>) {
        let defer_remote = self.defer_eos.load(Ordering::Relaxed);
        let loads_before = self.load_generation.load(Ordering::SeqCst);
        let ended_id = self.current_item().map(|item| item.id);

        for attempt in 1..=MAX_LOAD_ATTEMPTS {
            let next_item = {
                let mut queue = self.queue.lock_safe();
                // Checked under the queue lock, so a Next pressed just now is not added on top.
                if self.manual_switches.load(Ordering::SeqCst) > 0 {
                    return;
                }
                queue.next().cloned()
            };
            let Some(item) = next_item else {
                // After a failed load the queue is on a track that is not the loaded one.
                let _ = if attempt > 1 {
                    self.stop_unloaded()
                } else {
                    self.stop()
                };
                return;
            };
            if defer_remote && is_remote(&item.uri) {
                info!(
                    "Queue: deferring remote EOS transition to background loader: {}",
                    item.title
                );
                self.mark_waiting();
                events.push(PlayerEvent::AdvancePending(item));
                return;
            }
            let error = match self.load_uri_checked(&item.uri) {
                Ok(false) => return,
                Ok(true) => {
                    let started = self.start_after_move(self.fade_in_after_move());
                    info!(
                        "Queue: automatic transition after EOS to track: {}",
                        item.title
                    );
                    if matches!(started, Ok(true))
                        && ended_id.as_ref() == Some(&item.id)
                        && !self.is_load_superseded(loads_before + attempt)
                    {
                        events.push(PlayerEvent::TrackLooped);
                    }
                    return;
                }
                Err(error) => error,
            };
            // Each attempt is one load. Anything beyond that is the listener's own pick.
            if self.is_load_superseded(loads_before + attempt) {
                info!("Queue: automatic transition superseded by a newer selection");
                return;
            }
            let message = format!(
                "Failed to load the next track after EOS ({}): {error}",
                item.uri
            );
            error!("{}", redact_urls(&message));
            events.push(PlayerEvent::Error(redact_urls(&format!(
                "Failed to load {}: {error}",
                item.title
            ))));
        }
        let _ = self.stop_unloaded();
    }

    fn mark_stopped(&self) {
        self.inner.lock_safe().transport.state = PlaybackState::Stopped;
    }

    /// The host still has to resolve what plays next. A paused player keeps saying so.
    fn mark_waiting(&self) {
        if self.holds.held_during_move().is_none() {
            self.mark_stopped();
        }
    }

    /// Resets pipeline + `current_uri` after a fatal source/stream error while preserving the queue,
    /// so a subsequent Play cleanly re-invokes `load_uri` and re-resolves dynamic stream URLs.
    ///
    /// Waits for a load, seek or output change in progress. `false` when that replaced the source:
    /// the error belongs to the old one, and the new one must keep playing.
    pub(super) fn mark_errored(&self) -> bool {
        let failed_source = self.source_gen.load(Ordering::SeqCst);
        let _source_guard = self.source_lock.lock_safe();
        if self.source_gen.load(Ordering::SeqCst) != failed_source {
            return false;
        }
        self.bump_fade_generation();
        {
            let mut inner = self.inner.lock_safe();
            self.end_source(&mut inner);
            inner.source.current_uri = None;
        }
        let _ = self.close_output();
        true
    }
}
