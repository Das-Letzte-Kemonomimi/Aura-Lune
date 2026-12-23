//! Crossfade: two local tracks overlap on the deck's `audiomixer`, the old one fading out while the
//! new one fades in.
//!
//! - At the end of a track, the prepared one gets a pad offset so that it starts one crossfade
//!   before the current one ends. When the output reaches that point it becomes the current track.
//! - A manual Next/Previous restarts the deck with both tracks, so the change is heard at once
//!   instead of after everything already buffered.
//!
//! Tracks with different sample rates or channel counts are not mixed (nothing is resampled behind
//! the user's back); they get the plain fade-out and fade-in.
//!
//! Everything here runs on the control plane.

use super::deck::{Deck, SourceSpec, TrackSource};
use super::gapless::Following;
use super::*;
use domain::crossfade::overlap;

/// How far ahead of the mixer a track has to start, so none of it is already too late.
const SCHEDULE_MARGIN: Duration = Duration::from_millis(250);
/// A manual switch with less than this left of the old track is not worth overlapping.
const MIN_OVERLAP: Duration = Duration::from_millis(100);
/// How long a manual switch waits for the two decoders.
const PREROLL_TIMEOUT: Duration = Duration::from_millis(1500);

fn nanos(duration: Duration) -> u64 {
    u64::try_from(duration.as_nanos()).unwrap_or(u64::MAX)
}

/// How a request to crossfade into another track ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Crossfade {
    /// Both tracks are playing.
    Started,
    /// The two cannot be overlapped, and nothing was changed.
    Refused,
    /// They turned out not to mix after the old deck was taken down: the new track still has to
    /// be loaded.
    Abandoned,
}

/// Where on the mixer the prepared track goes.
struct Slot {
    /// Mixer running time at which it starts.
    offset_ns: u64,
    /// The current track's media time at that moment.
    starts_at: Duration,
    length: Duration,
}

/// `None` when it can no longer be crossfaded: different format, or too late.
fn find_slot(deck: &Deck, duration: Duration) -> Option<Slot> {
    let next = deck.next.as_ref()?;
    if deck.current.has_ended() || next.source.format()? != deck.current.format()? {
        return None;
    }
    // Repeating one track loops it back to back.
    let requested = match next.following {
        Following::Repeat { .. } => Duration::ZERO,
        Following::Queued { .. } => Duration::from_millis(next.crossfade_ms),
    };
    // The current track keeps at least half of itself: a short one would otherwise be taken over
    // almost as it starts, possibly while it is still fading in.
    let wanted = nanos(overlap(requested, duration / 2, next.source.duration()));
    let end = deck.current.running_time_of(duration)?;
    let earliest = deck.mixer_position_ns() + nanos(SCHEDULE_MARGIN);
    let offset_ns = end.saturating_sub(wanted).max(earliest);
    let length = Duration::from_nanos(end.checked_sub(offset_ns)?);
    Some(Slot {
        offset_ns,
        starts_at: duration.saturating_sub(length),
        length,
    })
}

impl AudioEngine {
    /// Gives the prepared track its place on the mixer. Caller holds `source_lock`.
    pub(super) fn schedule_next_unlocked(&self) {
        let scheduled = {
            let mut inner = self.inner.lock_safe();
            let Some(duration) = Self::duration_locked(&mut inner) else {
                return;
            };
            let Some(deck) = inner.source.deck.as_mut() else {
                return;
            };
            find_slot(deck, duration).is_some_and(|slot| {
                let Some(next) = deck.next.as_mut() else {
                    return false;
                };
                deck.current.set_fade_out(slot.starts_at, slot.length);
                next.source.set_fade_in(slot.length);
                if let Err(e) = next.source.connect(&deck.join, slot.offset_ns) {
                    warn!("Could not add the next track to the mixer: {e}");
                    return false;
                }
                next.source.release();
                next.scheduled = Some((slot.starts_at, slot.length));
                debug!("Crossfade of {:?} scheduled", slot.length);
                true
            })
        };
        if !scheduled {
            let following = self.drop_next_unlocked();
            if let Some(deck) = self.inner.lock_safe().source.deck.as_mut() {
                deck.rejected = following;
            }
        }
    }

    /// The output reached the overlap: the new track becomes the current one (queue, position and
    /// duration move over) while the old one fades out. Caller holds `source_lock`.
    pub(super) fn begin_overlap_unlocked(&self, events: &mut Vec<PlayerEvent>) {
        if self.loading_gen.load(Ordering::SeqCst) != 0 {
            return;
        }
        // Two tracks at most: one still fading out from the change before goes now.
        self.retire_outgoing_unlocked();
        let following = {
            let inner = self.inner.lock_safe();
            let next = inner
                .source
                .deck
                .as_ref()
                .and_then(|deck| deck.next.as_ref());
            let Some(next) = next else {
                return;
            };
            next.following.clone()
        };
        if let Following::Queued { id, .. } = &following
            && !self.advance_queue_to(id) {
                return;
            }
        let (finished, promoted_bin) = {
            let mut inner = self.inner.lock_safe();
            let sink_pos = Self::query_raw_sink_position(&inner);
            let position = Self::calculate_media_position(&mut inner);
            let pipeline = inner.pipeline.clone();
            let Some(deck) = inner.source.deck.as_mut() else {
                return;
            };
            let Some(next) = deck.next.take() else {
                return;
            };
            let Some((starts_at, length)) = next.scheduled else {
                return;
            };
            let old = std::mem::replace(&mut deck.current, next.source);
            deck.current.unlock_state();
            let promoted_bin = deck.current.bin();
            deck.rejected = None;
            let finished = if length.is_zero() {
                Some((pipeline, deck.join.clone(), old))
            } else {
                deck.outgoing = Some(deck::Outgoing {
                    source: old,
                    length,
                });
                None
            };
            let into_new = position.map_or(Duration::ZERO, |p| p.saturating_sub(starts_at));
            let sink_pts = sink_pos.unwrap_or(inner.transport.base_sink_pts);
            self.adopt_current_source(&mut inner, into_new, sink_pts);
            (finished, promoted_bin)
        };
        if let Some((pipeline, join, old)) = finished {
            old.unplug(&pipeline, &join);
        }
        let _ = promoted_bin.sync_state_with_parent();
        info!("Crossfading into the next track");
        if matches!(following, Following::Repeat { .. }) {
            events.push(PlayerEvent::TrackLooped);
        }
    }

    /// Whether the previous track is still fading out under the current one. A seek now would
    /// cut it off.
    pub fn is_overlapping(&self) -> bool {
        self.inner.lock_safe().is_overlapping()
    }

    /// Unplugs the track that has faded out. Caller holds `source_lock`.
    pub(super) fn retire_outgoing_unlocked(&self) {
        let (pipeline, join, outgoing) = {
            let mut inner = self.inner.lock_safe();
            let pipeline = inner.pipeline.clone();
            let Some(deck) = inner.source.deck.as_mut() else {
                return;
            };
            let Some(outgoing) = deck.outgoing.take() else {
                return;
            };
            deck.current.set_fade_in(Duration::ZERO);
            (pipeline, deck.join.clone(), outgoing)
        };
        outgoing.source.unplug(&pipeline, &join);
    }

    /// Crossfades from the playing track into `uri` right away, for a track change the user asked
    /// for. Anything but [`Crossfade::Started`] leaves the switch to the caller.
    pub(super) fn crossfade_into(&self, uri: &str) -> Crossfade {
        let Ok(uri) = crate::uri::media_uri_checked(uri) else {
            return Crossfade::Refused;
        };
        let incoming = SourceSpec::local(uri);
        if !incoming.is_local_file() || self.volume() <= 0.001 {
            return Crossfade::Refused;
        }
        let source_guard = self.source_lock.lock_safe();
        let (outgoing, from, length, volume, settings) = {
            let mut inner = self.inner.lock_safe();
            if inner.transport.state != PlaybackState::Playing
                || inner.transport.crossfade_duration_ms == 0
                || inner.transport.pending_seek.is_some()
                || inner.transport.deferred_seek_muted
            {
                return Crossfade::Refused;
            }
            let (Some(duration), Some(position)) = (
                Self::duration_locked(&mut inner),
                Self::calculate_media_position(&mut inner),
            ) else {
                return Crossfade::Refused;
            };
            let Some(deck) = inner.source.deck.as_ref() else {
                return Crossfade::Refused;
            };
            if !deck.is_mixer() || !deck.current.spec().is_local_file() {
                return Crossfade::Refused;
            }
            let requested = Duration::from_millis(inner.transport.crossfade_duration_ms);
            let length = overlap(requested, duration.saturating_sub(position), None);
            if length < MIN_OVERLAP {
                return Crossfade::Refused;
            }
            (
                deck.current.spec().clone(),
                position,
                length,
                inner.volume.clone(),
                inner.gain_settings(),
            )
        };

        // A provider load still resolving in the background must not replace this one.
        self.load_generation.fetch_add(1, Ordering::SeqCst);
        // Short ramp down, so cutting the buffered audio does not click.
        let generation = self.bump_fade_generation();
        Self::fade_out_equal_power(
            &volume,
            self.fade_level(),
            Duration::from_millis(20),
            &self.fade_generation,
            generation,
        );
        let Ok((pipeline, queue_in_pad)) = self.teardown_source_unlocked() else {
            return Crossfade::Abandoned;
        };
        let deck = Deck::held_pair(
            &pipeline,
            &queue_in_pad,
            outgoing,
            incoming,
            length,
            settings,
        )
        .and_then(|deck| start_overlap(&pipeline, deck, from, length));
        let deck = match deck {
            Ok(Some(deck)) => deck,
            Ok(None) => return Crossfade::Abandoned,
            Err(e) => {
                warn!("Could not crossfade into the next track: {e}");
                return Crossfade::Abandoned;
            }
        };
        {
            let mut inner = self.inner.lock_safe();
            inner.source.deck = Some(deck);
            inner.source.active_stem_project_id = None;
            self.adopt_current_source(&mut inner, Duration::ZERO, Duration::ZERO);
        }
        drop(source_guard);
        if let Err(e) = self.play_with_fade(true) {
            warn!("Could not start the crossfade: {e}");
            return Crossfade::Abandoned;
        }
        Crossfade::Started
    }

    /// Moves on to whatever follows the current track, crossfading where possible, as when the
    /// rest of the current track is silence. `Ok(false)` when nothing was changed.
    pub(super) fn crossfade_to_follower(&self) -> Result<bool, AudioEngineError> {
        let current_uri = self.current_uri();
        let Some(Following::Queued { id, uri }) = self.following(current_uri.as_deref()) else {
            return Ok(false);
        };
        let manual_switch = self.begin_manual_switch();
        match self.crossfade_into(&uri) {
            Crossfade::Started => {
                // Not if the user pressed Next just now: their change moves the queue itself.
                let mut queue = self.queue.lock_safe();
                if queue.peek_next().is_some_and(|item| item.id == id) {
                    queue.next();
                }
            }
            Crossfade::Refused => return Ok(false),
            Crossfade::Abandoned => {
                drop(manual_switch);
                self.play_next()?;
            }
        }
        Ok(true)
    }

    /// Makes the deck ready for a flushing seek. Returns `true` when the pipeline has to restart at
    /// the target instead.
    pub(super) fn needs_restart_to_seek(&self) -> bool {
        let inner = self.inner.lock_safe();
        inner
            .source
            .deck
            .as_ref()
            .is_some_and(|deck| deck.current.has_ended() || deck.outgoing.is_some())
    }

    /// A flushing seek restarts the mixer's timeline: a track waiting on it is dropped (it is
    /// prepared again later) and the current one moves back to offset zero. Caller holds
    /// `source_lock`.
    pub(super) fn reset_mixer_for_seek_unlocked(&self) {
        let mixed = {
            let inner = self.inner.lock_safe();
            inner.source.deck.as_ref().is_some_and(Deck::is_mixer)
        };
        if !mixed {
            return;
        }
        self.drop_next_unlocked();
        if let Some(deck) = self.inner.lock_safe().source.deck.as_ref() {
            deck.current.reset_offset();
        }
    }
}

/// Prerolls both held sources, moves the old one to `from` and starts mixing them. `Ok(None)` when
/// they cannot be mixed; the deck is removed again.
fn start_overlap(
    pipeline: &gst::Pipeline,
    mut deck: Deck,
    from: Duration,
    length: Duration,
) -> Result<Option<Deck>, AudioEngineError> {
    if let Err(e) = pipeline.set_state(gst::State::Paused) {
        deck.remove(pipeline);
        return Err(e.into());
    }
    let Some(mut outgoing) = deck.outgoing.take() else {
        deck.remove(pipeline);
        return Ok(None);
    };
    let ready = wait_ready(&[&deck.current, &outgoing.source])
        && outgoing.source.seek_held(from)
        && wait_ready(&[&outgoing.source]);
    let mixable = ready
        && outgoing.source.format().is_some()
        && outgoing.source.format() == deck.current.format();
    if !mixable {
        let join = deck.join.clone();
        outgoing.source.unplug(pipeline, &join);
        deck.remove(pipeline);
        return Ok(None);
    }
    // The new track's length is known only now: it must not be all fade-in.
    let length = overlap(length, length, deck.current.duration());
    outgoing.length = length;
    outgoing.source.set_fade_out(from, length);
    deck.current.set_fade_in(length);
    // Both inputs exist before either flows, so the mixer starts them together.
    let connected = deck
        .current
        .connect(&deck.join, 0)
        .and_then(|()| outgoing.source.connect(&deck.join, 0));
    if let Err(e) = connected {
        let join = deck.join.clone();
        outgoing.source.unplug(pipeline, &join);
        deck.remove(pipeline);
        return Err(e);
    }
    deck.current.release();
    outgoing.source.release();
    deck.outgoing = Some(outgoing);
    Ok(Some(deck))
}

fn wait_ready(sources: &[&TrackSource]) -> bool {
    let deadline = Instant::now() + PREROLL_TIMEOUT;
    while !sources.iter().all(|source| source.is_ready()) {
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(Duration::from_millis(2));
    }
    true
}
