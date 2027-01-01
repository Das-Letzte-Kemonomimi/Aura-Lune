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

use super::deck::{Deck, Overlap, SourceSpec, TrackSource};
use super::fades::SILENT_LEVEL;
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

/// Where the prepared track starts on the mixer, in nanoseconds of its running time, and how the two
/// overlap. `None` when it can no longer be crossfaded: different format, or too late.
fn find_slot(deck: &Deck, duration: Duration) -> Option<(u64, Overlap)> {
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
    let starts_at = duration.saturating_sub(length);
    Some((offset_ns, Overlap { starts_at, length }))
}

impl AudioEngine {
    /// Gives the prepared track its place on the mixer. Caller holds `source_lock`.
    pub(super) fn schedule_next_unlocked(&self) {
        if !self.try_schedule_next() {
            self.reject_next_unlocked();
        }
    }

    fn try_schedule_next(&self) -> bool {
        let mut inner = self.inner.lock_safe();
        let Some(duration) = inner.duration() else {
            // Not known yet: the next tick tries again.
            return true;
        };
        let Some(deck) = inner.source.deck_mut() else {
            return true;
        };
        let (Some((offset_ns, overlap)), Some(next)) = (find_slot(deck, duration), &mut deck.next)
        else {
            return false;
        };
        deck.current.set_fade_out(overlap.starts_at, overlap.length);
        next.source.set_fade_in(overlap.length);
        if let Err(e) = next.source.connect(&deck.join, offset_ns) {
            warn!("Could not add the next track to the mixer: {e}");
            return false;
        }
        next.source.release();
        next.scheduled = Some(overlap);
        debug!("Crossfade of {:?} scheduled", overlap.length);
        true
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
            let next = inner.source.deck().and_then(|deck| deck.next.as_ref());
            let Some(next) = next.filter(|next| next.scheduled.is_some()) else {
                return;
            };
            next.following.clone()
        };
        if let Following::Queued { id, .. } = &following
            && !self.advance_queue_to(id)
        {
            return;
        }
        let finished = {
            let mut inner = self.inner.lock_safe();
            let position = inner.media_position();
            let sink_pts = inner
                .sink_position()
                .unwrap_or(inner.transport.base_sink_pts);
            let Some(deck) = inner.source.deck_mut() else {
                return;
            };
            let Some((old, Some(overlap))) = deck.promote_next() else {
                return;
            };
            let finished = if overlap.length.is_zero() {
                Some(old)
            } else {
                deck.outgoing = Some(deck::Outgoing {
                    source: old,
                    length: overlap.length,
                });
                None
            };
            let into_new = position.saturating_sub(overlap.starts_at);
            self.adopt_current_source(&mut inner, into_new, sink_pts);
            finished
        };
        self.finish_handover(finished, &following, events);
        info!("Crossfading into the next track");
    }

    /// Whether the previous track is still fading out under the current one. A seek now would
    /// cut it off.
    pub fn is_overlapping(&self) -> bool {
        self.inner.lock_safe().is_overlapping()
    }

    /// Unplugs the track that has faded out. Caller holds `source_lock`.
    pub(super) fn retire_outgoing_unlocked(&self) {
        let outgoing = {
            let mut inner = self.inner.lock_safe();
            let Some(deck) = inner.source.deck_mut() else {
                return;
            };
            let Some(outgoing) = deck.outgoing.take() else {
                return;
            };
            deck.current.set_fade_in(Duration::ZERO);
            outgoing
        };
        outgoing.source.unplug();
    }

    /// Crossfades from the playing track into `uri` right away, for a track change the user asked
    /// for. Anything but [`Crossfade::Started`] leaves the switch to the caller.
    pub(super) fn crossfade_into(&self, uri: &str) -> Crossfade {
        let Ok(uri) = crate::uri::media_uri_checked(uri) else {
            return Crossfade::Refused;
        };
        let incoming = SourceSpec::local(uri);
        if !incoming.is_local_file() || self.volume() <= SILENT_LEVEL {
            return Crossfade::Refused;
        }
        let source_guard = self.source_lock.lock_safe();
        let (outgoing, from, length, settings) = {
            let mut inner = self.inner.lock_safe();
            let crossfade = Duration::from_millis(inner.transport.crossfade_duration_ms);
            if inner.transport.state != PlaybackState::Playing
                || crossfade.is_zero()
                || inner.transport.is_seeking()
            {
                return Crossfade::Refused;
            }
            let Some((position, rest)) = inner.position_and_rest() else {
                return Crossfade::Refused;
            };
            let length = overlap(crossfade, rest, None);
            let deck = inner.source.deck().filter(|deck| {
                deck.is_mixer() && deck.current.spec().is_local_file() && length >= MIN_OVERLAP
            });
            let Some(deck) = deck else {
                return Crossfade::Refused;
            };
            let outgoing = deck.current.spec().clone();
            (outgoing, position, length, inner.gain_settings())
        };

        // A provider load still resolving in the background must not replace this one.
        self.load_generation.fetch_add(1, Ordering::SeqCst);
        // Short ramp down, so cutting the buffered audio does not click.
        self.fade_out(Duration::from_millis(20));
        self.teardown_source_unlocked();
        let deck = Deck::held_pair(&self.graph, outgoing, incoming, length, settings)
            .and_then(|deck| start_overlap(&self.graph.pipeline, deck, from, length));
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
            inner.source.loaded = Loaded::Track(Box::new(deck));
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

    /// Whether the pipeline has to restart at the target of a seek: `concat` cannot go back to a
    /// source it has left, and a crossfade in progress ends with only the new track.
    pub(super) fn needs_restart_to_seek(&self) -> bool {
        let inner = self.inner.lock_safe();
        inner
            .source
            .deck()
            .is_some_and(|deck| deck.current.has_ended() || deck.outgoing.is_some())
    }

    /// A flushing seek restarts the mixer's timeline: a track waiting on it is dropped (it is
    /// prepared again later) and the current one moves back to offset zero. Caller holds
    /// `source_lock`.
    pub(super) fn reset_mixer_for_seek_unlocked(&self) {
        let is_mixer = |inner: &PipelineInner| inner.source.deck().is_some_and(Deck::is_mixer);
        if !is_mixer(&self.inner.lock_safe()) {
            return;
        }
        self.drop_next_unlocked();
        if let Some(deck) = self.inner.lock_safe().source.deck() {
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
        deck.remove();
        return Err(e.into());
    }
    let Some(mut outgoing) = deck.outgoing.take() else {
        deck.remove();
        return Ok(None);
    };
    let ready = wait_ready(&[&deck.current, &outgoing.source])
        && outgoing.source.seek_held(from)
        && wait_ready(&[&outgoing.source]);
    let mixable = ready
        && outgoing.source.format().is_some()
        && outgoing.source.format() == deck.current.format();
    if !mixable {
        outgoing.source.unplug();
        deck.remove();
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
        outgoing.source.unplug();
        deck.remove();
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
