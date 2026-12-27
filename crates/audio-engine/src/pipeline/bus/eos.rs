//! What happens when a track ends or fails.

use super::*;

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
            inner.transport.deferred_eos =
                Some((inner.transport.source_gen, inner.transport.seek_seq));
            return;
        }
        if !self.defer_eos.load(Ordering::Relaxed) {
            self.holds.begin_move(self.state() == PlaybackState::Paused);
            self.run_eos(events);
            return;
        }
        if self.eos_pending.swap(true, Ordering::SeqCst) {
            info!("End of track while the one before it is still pending; ignoring it");
            return;
        }
        self.holds.begin_move(self.state() == PlaybackState::Paused);
        events.push(PlayerEvent::EosPending(self.eos_ticket()));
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
            ended == (inner.transport.source_gen, inner.transport.seek_seq)
        };
        if is_still_ended {
            info!("The track change failed after the track had ended; moving on from it now");
            self.handle_eos(events);
        }
    }

    fn eos_ticket(&self) -> EosTicket {
        let inner = self.inner.lock_safe();
        EosTicket {
            load_generation: self.load_generation.load(Ordering::SeqCst),
            source_gen: inner.transport.source_gen,
            seek_seq: inner.transport.seek_seq,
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
            let ended = (ticket.source_gen, ticket.seek_seq);
            if ended == (inner.transport.source_gen, inner.transport.seek_seq) {
                inner.transport.deferred_eos = Some(ended);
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
            let old_state = self.inner.lock_safe().transport.state;
            let _ = self.stop();
            events.push(PlayerEvent::StateChanged {
                old: old_state,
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
                self.replay_current("LoopMode::Queue (single track)", events)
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
                Err(e) => {
                    let message = format!("Failed to repeat the stem mix: {e}");
                    error!("{message}");
                    self.mark_stopped();
                    events.push(PlayerEvent::Error(message));
                }
            }
            return;
        }
        let Some(uri) = self.inner.lock_safe().source.current_uri.clone() else {
            warn!("{} is active, but there is no URI to repeat", reason);
            self.mark_stopped();
            return;
        };
        // A remote track resolves over the network: the host does that, and reports what went wrong
        // (see `finish_replay`).
        if self.defer_eos.load(Ordering::Relaxed) && uri.starts_with("auralune-provider://") {
            info!(
                "{}: deferring the remote repeat to the background loader",
                reason
            );
            self.mark_waiting();
            events.push(PlayerEvent::ReplayPending(uri));
            return;
        }
        info!(
            "{}: reloading and replaying the track from the start: {}",
            reason, uri
        );
        let own_load = self.load_generation.load(Ordering::SeqCst) + 1;
        let loaded = self.load_uri_checked(&uri);
        if matches!(loaded, Ok(false)) || self.is_load_superseded(own_load) {
            info!("{reason}: the repeat was superseded by a newer selection");
            return;
        }
        if let Err(e) = loaded {
            let message = redact_urls(&format!("Failed to repeat track: {e}"));
            error!("{message}");
            self.mark_stopped();
            events.push(PlayerEvent::Error(message));
            return;
        }
        match self.start_after_move(Duration::ZERO) {
            Ok(true) => events.push(PlayerEvent::TrackLooped),
            Ok(false) => {}
            Err(e) => {
                let message = redact_urls(&format!("Failed to play repeated track: {e}"));
                error!("{message}");
                self.mark_stopped();
                events.push(PlayerEvent::Error(message));
            }
        }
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
        const MAX_ATTEMPTS: u64 = 3;
        let defer_remote = self.defer_eos.load(Ordering::Relaxed);
        let loads_before = self.load_generation.load(Ordering::SeqCst);
        let ended_id = self.current_item().map(|item| item.id);

        for attempt in 1..=MAX_ATTEMPTS {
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
            if defer_remote && item.uri.starts_with("auralune-provider://") {
                info!(
                    "Queue: deferring remote EOS transition to background loader: {}",
                    item.title
                );
                self.mark_waiting();
                events.push(PlayerEvent::AdvancePending(item));
                return;
            }
            match self.load_uri_checked(&item.uri) {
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
                Err(e) => {
                    // Each attempt is one load. Anything beyond that is the listener's own pick.
                    if self.is_load_superseded(loads_before + attempt) {
                        info!("Queue: automatic transition superseded by a newer selection");
                        return;
                    }
                    error!(
                        "{}",
                        redact_urls(&format!(
                            "Failed to load the next track after EOS ({}): {e}",
                            item.uri
                        ))
                    );
                    events.push(PlayerEvent::Error(redact_urls(&format!(
                        "Failed to load {}: {e}",
                        item.title
                    ))));
                }
            }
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
        let pipeline = {
            let mut inner = self.inner.lock_safe();
            inner.transport.state = PlaybackState::Stopped;
            inner.source.current_uri = None;
            inner.transport.cached_duration = None;
            inner.transport.base_media_pos = Duration::ZERO;
            inner.transport.base_sink_pts = Duration::ZERO;
            inner.transport.pending_seek = None;
            inner.transport.deferred_seek_muted = false;
            inner.transport.deferred_seek_started_at = None;
            inner.transport.source_gen = inner.transport.source_gen.wrapping_add(1);
            self.source_gen
                .store(inner.transport.source_gen, Ordering::SeqCst);
            inner.pipeline.clone()
        };
        let _ = self.close_output(&pipeline);
        true
    }
}
