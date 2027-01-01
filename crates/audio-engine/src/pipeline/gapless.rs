//! Joining tracks: near the end of a track the next local one is decoded ahead of time into the
//! deck (see `deck.rs`). The playback ticker keeps that choice in step with the queue, and drives
//! the handover: back to back through `concat` (here), or overlapping through the mixer
//! (`crossfade.rs`).
//!
//! Everything here runs on the control plane. `source_lock` guards the shape of the deck.

use super::deck::{Deck, OtherTrack, PreparedNext, SourceSpec, TrackSource};
use super::*;
use domain::redact::redact_urls;

/// How long before the end of a track (and of its crossfade) the next one is prepared.
const PREPARE_AHEAD: Duration = Duration::from_secs(10);
/// How long after the overlap the faded-out track is unplugged.
const RETIRE_MARGIN: Duration = Duration::from_millis(300);

/// What plays after the current track.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Following {
    /// The queue's next item.
    Queued { id: String, uri: String },
    /// The same track again (repeat).
    Repeat { uri: String },
}

/// What the deck needs next.
enum Step {
    Prepare(Following),
    Drop,
    /// Give the prepared track its place on the mixer.
    Schedule,
    /// The overlap has started: the prepared track becomes the current one.
    HandOver,
    /// The overlap is over: unplug the old track.
    Retire,
}

impl PipelineInner {
    pub(super) fn is_looping_section(&self) -> bool {
        self.source.looped_section_uri.is_some()
            && self.source.looped_section_uri == self.source.current_uri
    }
}

impl AudioEngine {
    /// What should play when the current track ends, or `None` when playback stops there.
    /// Takes the queue lock: allowed while holding `inner`, never the other way round.
    pub(super) fn following(&self, current_uri: Option<&str>) -> Option<Following> {
        if self.stop_after_current() {
            return None;
        }
        let queue = self.queue.lock_safe();
        let repeats = match queue.loop_mode {
            LoopMode::Track => true,
            LoopMode::Queue => queue.items.is_empty(),
            LoopMode::None => false,
        };
        if repeats {
            return current_uri.map(|uri| Following::Repeat {
                uri: uri.to_string(),
            });
        }
        queue.peek_next().map(|item| Following::Queued {
            id: item.id.clone(),
            uri: item.uri.clone(),
        })
    }

    /// The follower to join to the current track, if the current playback allows it at all.
    /// `concat` cannot overlap, so a crossfade set while it plays gets the plain fade instead.
    fn follower(&self, inner: &PipelineInner) -> Option<Following> {
        if inner.transport.state == PlaybackState::Stopped || inner.is_looping_section() {
            return None;
        }
        let deck = inner.source.deck()?;
        if (!deck.is_mixer() && inner.transport.crossfade_duration_ms > 0)
            || !deck.current.spec().is_local_file()
        {
            return None;
        }
        self.following(inner.source.current_uri.as_deref())
    }

    /// Says whether a section of the current track is being looped. The caller does the seeking
    /// back; until it is switched off, nothing else is mixed in and the track does not fade out.
    /// It applies to the current track only.
    pub fn set_section_loop(&self, active: bool) {
        let mut inner = self.inner.lock_safe();
        inner.source.looped_section_uri =
            active.then(|| inner.source.current_uri.clone()).flatten();
    }

    /// Whether a section of the current track is being looped.
    pub fn has_section_loop(&self) -> bool {
        self.inner.lock_safe().is_looping_section()
    }

    fn ends_within(inner: &mut PipelineInner, window: Duration) -> bool {
        if inner.transport.state != PlaybackState::Playing || inner.transport.is_seeking() {
            return false;
        }
        let (_, current, pending) = inner.graph.pipeline.state(gst::ClockTime::ZERO);
        if current != gst::State::Playing || pending != gst::State::VoidPending {
            return false;
        }
        inner
            .position_and_rest()
            .is_some_and(|(_, rest)| rest <= window)
    }

    fn has_reached(inner: &mut PipelineInner, at: Duration) -> bool {
        inner.transport.state == PlaybackState::Playing
            && inner.transport.pending_seek.is_none()
            && inner.media_position() >= at
    }

    /// Prepares the next track when the current one nears its end, drops a prepared track that no
    /// longer follows (queue edit, shuffle, repeat, crossfade or "stop after current"), and moves
    /// a crossfade along.
    pub(super) fn sync_next_track(&self, events: &mut Vec<PlayerEvent>) {
        // The track is over: `finish_eos` moves the queue, so nothing may take over before it.
        if self.eos_pending.load(Ordering::SeqCst) {
            return;
        }
        self.retry_deferred_handover(events);
        self.sync_next_track_within(PREPARE_AHEAD, events);
    }

    /// Whether a track change the user asked for is under way.
    pub(super) fn is_changing_track(&self) -> bool {
        self.manual_switches.load(Ordering::SeqCst) > 0
            || self.loading_gen.load(Ordering::SeqCst) != 0
    }

    /// Catches up with a handover that arrived during a track change. If the change went through,
    /// the deck is a new one and nothing happens; if it failed, the output is on the next track.
    fn retry_deferred_handover(&self, events: &mut Vec<PlayerEvent>) {
        if self.is_changing_track() {
            return;
        }
        let deferred = self.inner.lock_safe().transport.deferred_handover.take();
        if let Some(group) = deferred {
            self.complete_handover(group, events);
        }
    }

    /// Moves the queue on to the prepared track `id`, unless the user has moved it meanwhile.
    /// Checked under the queue lock, so a Next pressed just now cannot be added on top.
    pub(super) fn advance_queue_to(&self, id: &str) -> bool {
        let mut queue = self.queue.lock_safe();
        if self.manual_switches.load(Ordering::SeqCst) > 0
            || queue.peek_next().is_none_or(|item| item.id != id)
        {
            return false;
        }
        queue.next();
        true
    }

    fn sync_next_track_within(&self, window: Duration, events: &mut Vec<PlayerEvent>) {
        // A load or stop in progress owns the deck; the next tick tries again.
        let Ok(_source_guard) = self.source_lock.try_lock() else {
            return;
        };
        if self.manual_switches.load(Ordering::SeqCst) > 0 {
            return;
        }
        let step = {
            let mut inner = self.inner.lock_safe();
            self.next_step(&mut inner, window)
        };
        match step {
            Some(Step::Prepare(following)) => self.prepare_next_unlocked(following),
            Some(Step::Drop) => drop(self.drop_next_unlocked()),
            Some(Step::Schedule) => self.schedule_next_unlocked(),
            Some(Step::HandOver) => self.begin_overlap_unlocked(events),
            Some(Step::Retire) => self.retire_outgoing_unlocked(),
            None => {}
        }
    }

    fn next_step(&self, inner: &mut PipelineInner, window: Duration) -> Option<Step> {
        let outgoing = inner.source.deck()?.outgoing.as_ref();
        let faded_out = outgoing.map(|old| old.length);
        if faded_out.is_some_and(|length| Self::has_reached(inner, length + RETIRE_MARGIN)) {
            return Some(Step::Retire);
        }
        // A short track's own successor is prepared while its predecessor still fades out.
        let deck = inner.source.deck()?;
        let mixed = deck.is_mixer();
        let ended = deck.current.has_ended();
        // Once the decoder is done, `concat` has moved on: the handover decides from here.
        if ended && !mixed {
            return None;
        }
        let wanted = self.follower(inner);
        let crossfade_ms = inner.transport.crossfade_duration_ms;
        let deck = inner.source.deck()?;
        let Some(next) = &deck.next else {
            let wanted = wanted.filter(|wanted| deck.rejected.as_ref() != Some(wanted))?;
            let window = window.saturating_add(Duration::from_millis(crossfade_ms));
            return (!ended && Self::ends_within(inner, window)).then_some(Step::Prepare(wanted));
        };
        if wanted.as_ref() != Some(&next.following) || (mixed && next.crossfade_ms != crossfade_ms)
        {
            return Some(Step::Drop);
        }
        match next.scheduled {
            _ if !mixed => None,
            Some(overlap) => Self::has_reached(inner, overlap.starts_at).then_some(Step::HandOver),
            None => next.source.is_ready().then_some(Step::Schedule),
        }
    }

    /// Caller holds `source_lock`.
    fn prepare_next_unlocked(&self, following: Following) {
        let (join, mixed, current, settings, crossfade_ms) = {
            let inner = self.inner.lock_safe();
            let Some(deck) = inner.source.deck() else {
                return;
            };
            (
                deck.join.clone(),
                deck.is_mixer(),
                deck.current.spec().clone(),
                inner.gain_settings(),
                inner.transport.crossfade_duration_ms,
            )
        };
        let spec = match &following {
            Following::Repeat { .. } => Some(current),
            Following::Queued { uri, .. } => crate::uri::media_uri_checked(uri)
                .ok()
                .map(SourceSpec::local),
        };
        let source = spec.filter(SourceSpec::is_local_file).and_then(|spec| {
            Deck::plug_next(&self.graph.pipeline, &join, mixed, spec, settings)
                .inspect_err(|e| {
                    let reason = redact_urls(&e.to_string());
                    warn!("Could not prepare the next track: {reason}");
                })
                .ok()
        });

        let mut inner = self.inner.lock_safe();
        // ReplayGain may have changed while the decoder was being built.
        let settings = inner.gain_settings();
        let Some(deck) = inner.source.deck_mut() else {
            return;
        };
        match source {
            Some(source) => {
                debug!("Prepared the next track");
                source.gain().apply(settings);
                deck.next = Some(PreparedNext {
                    source,
                    following,
                    crossfade_ms,
                    scheduled: None,
                });
            }
            None => deck.rejected = Some(following),
        }
    }

    /// Unplugs the prepared track and returns what it was. Caller holds `source_lock`.
    pub(super) fn drop_next_unlocked(&self) -> Option<Following> {
        let next = {
            let mut inner = self.inner.lock_safe();
            let deck = inner.source.deck_mut()?;
            let next = deck.next.take()?;
            // Takes back a fade-out that was scheduled for this track.
            deck.current.set_fade_out(Duration::ZERO, Duration::ZERO);
            next
        };
        next.source.unplug();
        Some(next.following)
    }

    /// Unplugs the prepared track and leaves it to the normal end-of-track handling. Caller holds
    /// `source_lock`.
    pub(super) fn reject_next_unlocked(&self) {
        let following = self.drop_next_unlocked();
        if let Some(deck) = self.inner.lock_safe().source.deck_mut() {
            deck.rejected = following;
        }
    }

    /// The output reached the stream `group`. If that is the track prepared on `concat`, it becomes
    /// the current one: queue, position and duration move over at this moment.
    pub(super) fn complete_handover(&self, group: gst::GroupId, events: &mut Vec<PlayerEvent>) {
        // A track change under way replaces the deck, unless it fails. `concat` has switched
        // either way and says so only once, so remember it.
        if self.is_changing_track() {
            self.inner.lock_safe().transport.deferred_handover = Some(group);
            return;
        }
        let source_guard = self.source_lock.lock_safe();
        let (following, current_uri) = {
            let inner = self.inner.lock_safe();
            let deck = inner.source.deck().filter(|deck| !deck.is_mixer());
            let next = deck.and_then(|deck| deck.next.as_ref());
            let Some(next) = next.filter(|next| next.source.is_stream(group)) else {
                return;
            };
            (next.following.clone(), inner.source.current_uri.clone())
        };
        // The queue, repeat mode or "stop after current" changed after `concat` had already
        // switched: handle this like an ordinary end of track instead.
        if self.following(current_uri.as_deref()).as_ref() != Some(&following) {
            drop(source_guard);
            self.handle_eos(events);
            return;
        }

        if let Following::Queued { id, .. } = &following
            && !self.advance_queue_to(id)
        {
            self.inner.lock_safe().transport.deferred_handover = Some(group);
            return;
        }
        let finished = {
            let mut inner = self.inner.lock_safe();
            let promoted = inner.source.deck_mut().and_then(Deck::promote_next);
            let Some((finished, _)) = promoted else {
                return;
            };
            self.adopt_current_source(&mut inner, Duration::ZERO, Duration::ZERO);
            finished
        };
        self.finish_handover(Some(finished), &following, events);
        info!("Gapless transition to the next track");
    }

    /// The part of a handover that waits for GStreamer, without `inner`: unplugs the track that is
    /// `finished` and lets the promoted one follow the pipeline. Caller holds `source_lock`.
    pub(super) fn finish_handover(
        &self,
        finished: Option<TrackSource>,
        following: &Following,
        events: &mut Vec<PlayerEvent>,
    ) {
        if let Some(finished) = finished {
            finished.unplug();
        }
        let promoted = self
            .inner
            .lock_safe()
            .source
            .deck()
            .map(|deck| deck.current.bin());
        if let Some(bin) = promoted {
            let _ = bin.sync_state_with_parent();
        }
        if matches!(following, Following::Repeat { .. }) {
            events.push(PlayerEvent::TrackLooped);
        }
    }

    /// Points the engine state at the deck's new current source, which is `media_pos` into its
    /// track while the output is at `sink_pts`.
    pub(super) fn adopt_current_source(
        &self,
        inner: &mut PipelineInner,
        media_pos: Duration,
        sink_pts: Duration,
    ) {
        let Some(deck) = inner.source.deck() else {
            return;
        };
        let uri = deck.current.spec().resolved.uri.clone();
        inner.source.current_uri = Some(uri.clone());
        inner.source.original_track_uri = Some(uri);
        inner.transport.cached_duration = None;
        inner.transport.rebase(media_pos, sink_pts);
        inner.transport.pending_seek = None;
        self.source_gen.fetch_add(1, Ordering::SeqCst);
    }

    /// The track a bus message comes from, if that is not the current one: the prepared one, or the
    /// one fading out.
    pub(super) fn other_track(&self, object: &gst::Object) -> Option<OtherTrack> {
        let inner = self.inner.lock_safe();
        inner.source.deck()?.other_track(object)
    }

    /// A decode error in another track must not stop the one playing: drop that track and, for the
    /// next one, let the normal end-of-track handling report it. Returns whether playback can
    /// ignore the error.
    pub(super) fn reject_failed_next(&self, object: &gst::Object) -> bool {
        let _source_guard = self.source_lock.lock_safe();
        match self.other_track(object) {
            Some(OtherTrack::Next) => self.reject_next_unlocked(),
            Some(OtherTrack::Outgoing) => self.retire_outgoing_unlocked(),
            None => {
                // One broken file posts several errors. Those read after its decoder was unplugged
                // come from an element that is no longer part of the pipeline.
                let pipeline = self.graph.pipeline.upcast_ref::<gst::Object>();
                return object != pipeline && !object.has_as_ancestor(pipeline);
            }
        }
        true
    }

    /// Whether the playing track is fully decoded: its last second or so is still buffered.
    pub(super) fn current_source_ended(&self) -> bool {
        let inner = self.inner.lock_safe();
        inner
            .source
            .deck()
            .is_some_and(|deck| deck.current.has_ended())
    }

    /// Jumps to the end of the track (to cut trailing silence) and moves on: straight into a
    /// crossfade with the next track where possible, otherwise to just before the end, with the
    /// next track ready to take over. Returns whether it jumped within the current track, as
    /// opposed to changing tracks or doing nothing.
    pub fn skip_to_track_end(&self, near_end: Duration) -> Result<bool, AudioEngineError> {
        // The loop jumps back before the track ends.
        if self.has_section_loop() {
            return Ok(false);
        }
        // The track has ended, or is being replaced: the next one is on its way.
        if self.eos_pending.load(Ordering::SeqCst) || self.is_changing_track() {
            return Ok(false);
        }
        if self.crossfade_to_follower()? {
            return Ok(false);
        }
        // The decoder is already done, so the next track is moments away.
        if self.current_source_ended() {
            return Ok(false);
        }
        self.sync_next_track_within(Duration::MAX, &mut Vec::new());
        self.seek(near_end)?;
        Ok(true)
    }

    /// Replaces the deck with a fresh one for the playing track. The pipeline must be in `Null`
    /// and the caller holds `source_lock`.
    pub(super) fn rebuild_deck_unlocked(&self) -> Result<(), AudioEngineError> {
        let deck = {
            let source = &mut self.inner.lock_safe().source;
            match std::mem::take(&mut source.loaded) {
                Loaded::Track(deck) => deck,
                other => {
                    source.loaded = other;
                    return Ok(());
                }
            }
        };
        let deck = self.build_deck(deck.remove())?;
        self.inner.lock_safe().source.loaded = Loaded::Track(Box::new(deck));
        Ok(())
    }
}
