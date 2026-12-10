//! Gapless playback: near the end of a track the next local one is decoded ahead of time into the
//! deck (see `deck.rs`). The playback ticker keeps that choice in step with the queue, and
//! completes the handover when the output reaches the new stream.
//!
//! Everything here runs on the control plane. `source_lock` guards the shape of the deck.

use super::deck::{Deck, PreparedNext, SourceSpec};
use super::*;
use domain::redact::redact_urls;

/// How long before the end of a track the next one is prepared.
const PREPARE_AHEAD: Duration = Duration::from_secs(10);

/// What plays after the current track.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Following {
    /// The queue's next item.
    Queued { id: String, uri: String },
    /// The same track again (repeat).
    Repeat { uri: String },
}

enum Change {
    Prepare(Following),
    Drop,
}

impl AudioEngine {
    /// What should play when the current track ends, or `None` when playback stops there.
    /// Takes the queue lock: allowed while holding `inner`, never the other way round.
    fn following(&self, current_uri: Option<&str>) -> Option<Following> {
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

    /// The follower to chain gaplessly, if the current playback allows it at all. A crossfade
    /// setting above zero asks for a fade between tracks instead.
    fn gapless_follower(&self, inner: &PipelineInner) -> Option<Following> {
        if inner.state == PlaybackState::Stopped || inner.crossfade_duration_ms > 0 {
            return None;
        }
        if !inner.deck.as_ref()?.current.spec().is_local_file() {
            return None;
        }
        self.following(inner.current_uri.as_deref())
    }

    fn ends_within(inner: &mut PipelineInner, window: Duration) -> bool {
        if inner.state != PlaybackState::Playing
            || inner.pending_seek.is_some()
            || inner.deferred_seek_muted
        {
            return false;
        }
        match (
            Self::duration_locked(inner),
            Self::calculate_media_position(inner),
        ) {
            (Some(duration), Some(position)) => duration.saturating_sub(position) <= window,
            _ => false,
        }
    }

    /// Prepares the next track when the current one nears its end, and drops a prepared track that
    /// no longer follows (queue edit, shuffle, repeat, crossfade or "stop after current").
    pub(super) fn sync_next_track(&self) {
        self.sync_next_track_within(PREPARE_AHEAD);
    }

    fn sync_next_track_within(&self, window: Duration) {
        // A load or stop in progress owns the deck; the next tick tries again.
        let Ok(_source_guard) = self.source_lock.try_lock() else {
            return;
        };
        if self.manual_switches.load(Ordering::SeqCst) > 0 {
            return;
        }
        let change = {
            let mut inner = self.inner.lock_safe();
            let wanted = self.gapless_follower(&inner);
            let Some(deck) = inner.deck.as_ref() else {
                return;
            };
            // Once the decoder is done, `concat` has moved on: the handover decides from here.
            if deck.current.has_ended() {
                return;
            }
            match (&deck.next, wanted) {
                (Some(next), Some(wanted)) if next.following == wanted => return,
                (Some(_), _) => Change::Drop,
                (None, Some(wanted)) if deck.rejected.as_ref() != Some(&wanted) => {
                    if !Self::ends_within(&mut inner, window) {
                        return;
                    }
                    Change::Prepare(wanted)
                }
                (None, _) => return,
            }
        };
        match change {
            Change::Prepare(following) => self.prepare_next_unlocked(following),
            Change::Drop => {
                self.drop_next_unlocked();
            }
        }
    }

    /// Caller holds `source_lock`.
    fn prepare_next_unlocked(&self, following: Following) {
        let (pipeline, concat, current) = {
            let inner = self.inner.lock_safe();
            let Some(deck) = inner.deck.as_ref() else {
                return;
            };
            (
                inner.pipeline.clone(),
                deck.concat.clone(),
                deck.current.spec().clone(),
            )
        };
        let spec = match &following {
            Following::Repeat { .. } => Some(current),
            Following::Queued { uri, .. } => crate::uri::media_uri_checked(uri)
                .ok()
                .map(SourceSpec::local),
        };
        let source = spec.filter(SourceSpec::is_local_file).and_then(|spec| {
            Deck::plug_next(&pipeline, &concat, spec)
                .inspect_err(|e| {
                    warn!(
                        "Could not prepare the next track: {}",
                        redact_urls(&e.to_string())
                    )
                })
                .ok()
        });

        let mut inner = self.inner.lock_safe();
        let Some(deck) = inner.deck.as_mut() else {
            return;
        };
        match source {
            Some(source) => {
                debug!("Prepared the next track for a gapless transition");
                deck.next = Some(PreparedNext { source, following });
            }
            None => deck.rejected = Some(following),
        }
    }

    /// Unplugs the prepared track and returns what it was. Caller holds `source_lock`.
    fn drop_next_unlocked(&self) -> Option<Following> {
        let (pipeline, concat, next) = {
            let mut inner = self.inner.lock_safe();
            let pipeline = inner.pipeline.clone();
            let deck = inner.deck.as_mut()?;
            let next = deck.next.take()?;
            (pipeline, deck.concat.clone(), next)
        };
        next.source.unplug(&pipeline, &concat);
        Some(next.following)
    }

    /// The output reached the stream `group`. If that is the prepared track, it becomes the
    /// current one: queue, position and duration move over at this moment.
    pub(super) fn complete_handover(&self, group: gst::GroupId, events: &mut Vec<PlayerEvent>) {
        // A track change the user asked for is under way and replaces the deck anyway.
        if self.manual_switches.load(Ordering::SeqCst) > 0
            || self.loading_gen.load(Ordering::SeqCst) != 0
        {
            return;
        }
        let source_guard = self.source_lock.lock_safe();
        let (following, current_uri) = {
            let inner = self.inner.lock_safe();
            let Some(next) = inner.deck.as_ref().and_then(|deck| deck.next.as_ref()) else {
                return;
            };
            if !next.source.is_stream(group) {
                return;
            }
            (next.following.clone(), inner.current_uri.clone())
        };
        // The queue, repeat mode or "stop after current" changed after `concat` had already
        // switched: handle this like an ordinary end of track instead.
        if self.following(current_uri.as_deref()).as_ref() != Some(&following) {
            drop(source_guard);
            self.handle_eos(events);
            return;
        }

        if matches!(following, Following::Queued { .. }) {
            self.queue.lock_safe().next();
        }
        let (pipeline, concat, finished) = {
            let mut inner = self.inner.lock_safe();
            let pipeline = inner.pipeline.clone();
            let Some(deck) = inner.deck.as_mut() else {
                return;
            };
            let Some(next) = deck.next.take() else {
                return;
            };
            let concat = deck.concat.clone();
            let finished = std::mem::replace(&mut deck.current, next.source);
            deck.rejected = None;
            let uri = deck.current.spec().resolved.uri.clone();
            inner.current_uri = Some(uri.clone());
            inner.original_track_uri = Some(uri);
            inner.cached_duration = None;
            inner.base_media_pos = Duration::ZERO;
            inner.base_sink_pts = Duration::ZERO;
            inner.pending_seek = None;
            inner.source_gen = inner.source_gen.wrapping_add(1);
            self.source_gen.store(inner.source_gen, Ordering::SeqCst);
            (pipeline, concat, finished)
        };
        finished.unplug(&pipeline, &concat);
        self.set_source_track_gain(None);
        info!("Gapless transition to the next track");
        if matches!(following, Following::Repeat { .. }) {
            events.push(PlayerEvent::TrackLooped);
        }
    }

    /// Whether a bus message comes from the prepared track.
    pub(super) fn is_from_next_track(&self, object: &gst::Object) -> bool {
        let inner = self.inner.lock_safe();
        inner
            .deck
            .as_ref()
            .and_then(|deck| deck.next.as_ref())
            .is_some_and(|next| next.source.contains(object))
    }

    /// A decode error in the prepared track must not stop the one playing: drop it and let the
    /// normal end-of-track handling report it. Returns whether playback can ignore the error.
    pub(super) fn reject_failed_next(&self, object: &gst::Object) -> bool {
        let _source_guard = self.source_lock.lock_safe();
        if !self.is_from_next_track(object) {
            // One broken file posts several errors. Those read after its decoder was unplugged
            // come from an element that is no longer part of the pipeline.
            let pipeline = self.inner.lock_safe().pipeline.clone();
            return object != pipeline.upcast_ref::<gst::Object>()
                && !object.has_as_ancestor(&pipeline);
        }
        let following = self.drop_next_unlocked();
        if let Some(deck) = self.inner.lock_safe().deck.as_mut() {
            deck.rejected = following;
        }
        true
    }

    /// Whether the playing track is fully decoded: its last second or so is still buffered.
    pub(super) fn current_source_ended(&self) -> bool {
        let inner = self.inner.lock_safe();
        inner
            .deck
            .as_ref()
            .is_some_and(|deck| deck.current.has_ended())
    }

    /// Jumps to just before the end of the track (to cut trailing silence), with the next track
    /// ready to take over.
    pub fn skip_to_track_end(&self, near_end: Duration) -> Result<(), AudioEngineError> {
        // The decoder is already done, so the next track is moments away.
        if self.current_source_ended() {
            return Ok(());
        }
        self.sync_next_track_within(Duration::MAX);
        self.seek(near_end)
    }

    /// Seeks after the decoder finished: `concat` cannot go back to a source it has left, so the
    /// pipeline restarts at the target.
    pub(super) fn restart_at(&self, position: Duration) -> Result<(), AudioEngineError> {
        let _source_guard = self.source_lock.lock_safe();
        let pipeline = self.inner.lock_safe().pipeline.clone();
        self.restart_output_unlocked(&pipeline, Some(position))
    }

    /// Replaces the deck with a fresh one for the playing track. The pipeline must be in `Null`
    /// and the caller holds `source_lock`.
    pub(super) fn rebuild_deck_unlocked(&self) -> Result<(), AudioEngineError> {
        let (pipeline, queue_in, deck) = {
            let mut inner = self.inner.lock_safe();
            let Some(deck) = inner.deck.take() else {
                return Ok(());
            };
            (inner.pipeline.clone(), inner.queue_in.clone(), deck)
        };
        let spec = deck.remove(&pipeline);
        let queue_in_pad = queue_in
            .static_pad("sink")
            .ok_or(AudioEngineError::MissingElement("queue_in.sink"))?;
        let deck = Deck::new(&pipeline, &queue_in_pad, spec)?;
        self.inner.lock_safe().deck = Some(deck);
        Ok(())
    }
}
