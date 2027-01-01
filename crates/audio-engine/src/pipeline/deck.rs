//! The decoders feeding the pipeline: one source per track, joined into `queue_in`.
//!
//! ```text
//! source:  uridecodebin ! audioconvert ! F32LE ! rgvolume ! identity ─┐
//!                                                                    ├─ join ─ queue_in ─ …
//! source:  uridecodebin ! audioconvert ! F32LE ! rgvolume ! identity ─┘
//! ```
//!
//! With crossfade off the join is `concat`, which forwards one input at a time: on the last buffer
//! of the current source it switches to the next one and continues the same timeline, so the output
//! never stops. With a crossfade it is `audiomixer`, which adds the inputs together; a pad offset
//! says when each one starts, and `envelope.rs` fades them.

use super::envelope::watch_mixer_position;
use super::track_gain::GainSettings;
use super::*;
use crate::elements::{discard, make, pad};

pub(super) use super::track_source::{SourceSpec, TrackSource};

/// The track prepared to follow the current one.
pub(super) struct PreparedNext {
    pub(super) source: TrackSource,
    pub(super) following: gapless::Following,
    /// The crossfade setting it was prepared for.
    pub(super) crossfade_ms: u64,
    /// Its place on the mixer, once it has one.
    pub(super) scheduled: Option<Overlap>,
}

/// Where two tracks play together, measured on the one that ends.
#[derive(Debug, Clone, Copy)]
pub(super) struct Overlap {
    pub(super) starts_at: Duration,
    pub(super) length: Duration,
}

/// A track in the deck besides the current one.
pub(super) enum OtherTrack {
    Next,
    Outgoing,
}

/// The track that is fading out under the current one.
pub(super) struct Outgoing {
    pub(super) source: TrackSource,
    /// How long the overlap lasts, measured on the current track.
    pub(super) length: Duration,
}

/// The join with the playing source and, around a track change, a second one.
pub(super) struct Deck {
    pub(super) join: gst::Element,
    /// How far the mixer has got; `None` when the join is `concat`.
    mixer_position: Option<Arc<AtomicU64>>,
    pub(super) current: TrackSource,
    pub(super) next: Option<PreparedNext>,
    pub(super) outgoing: Option<Outgoing>,
    /// A follower that failed to decode or cannot be crossfaded; it is left to the normal
    /// end-of-track handling.
    pub(super) rejected: Option<gapless::Following>,
}

impl Deck {
    /// Builds a deck playing `spec` into the pipeline, with a mixer when `mixed`.
    pub(super) fn new(
        graph: &Graph,
        spec: SourceSpec,
        mixed: bool,
        settings: GainSettings,
    ) -> Result<Self, AudioEngineError> {
        let mut deck = Self::with_join(graph, spec, mixed, settings)?;
        if let Err(err) = deck.current.connect(&deck.join, 0) {
            deck.remove();
            return Err(err);
        }
        deck.current.start();
        Ok(deck)
    }

    /// Builds a mixer deck with two sources held back: `incoming` becomes the current track and
    /// `outgoing` fades out under it. The caller prerolls, connects and releases both.
    pub(super) fn held_pair(
        graph: &Graph,
        outgoing: SourceSpec,
        incoming: SourceSpec,
        length: Duration,
        settings: GainSettings,
    ) -> Result<Self, AudioEngineError> {
        let mut deck = Self::with_join(graph, incoming, true, settings)?;
        deck.current.hold();
        deck.current.start();
        match TrackSource::build(&graph.pipeline, outgoing, settings, false) {
            Ok(mut source) => {
                source.hold();
                source.start();
                deck.outgoing = Some(Outgoing { source, length });
                Ok(deck)
            }
            Err(err) => {
                deck.remove();
                Err(err)
            }
        }
    }

    /// Builds the join and the source of `spec`, which is not connected yet.
    fn with_join(
        graph: &Graph,
        spec: SourceSpec,
        mixed: bool,
        settings: GainSettings,
    ) -> Result<Self, AudioEngineError> {
        let (join, mixer_position) = add_join(graph, mixed)?;
        let current = TrackSource::build(&graph.pipeline, spec, settings, false)
            .inspect_err(|_| discard(&join))?;
        Ok(Self {
            join,
            mixer_position,
            current,
            next: None,
            outgoing: None,
            rejected: None,
        })
    }

    /// Whether the join can overlap two tracks.
    pub(super) fn is_mixer(&self) -> bool {
        self.mixer_position.is_some()
    }

    /// Running time the mixer has produced audio up to.
    pub(super) fn mixer_position_ns(&self) -> u64 {
        self.mixer_position
            .as_ref()
            .map_or(0, |position| position.load(Ordering::Acquire))
    }

    /// Whether the mixer holds a second track to overlap with: one waiting for its start, or the
    /// one still fading out. The plain fade-out at the end must not run then.
    pub(super) fn will_overlap(&self) -> bool {
        self.is_mixer() && (self.next.is_some() || self.outgoing.is_some())
    }

    /// Plugs in the decoder of the next track while the current one plays. `concat` takes it right
    /// away and lets it wait for its turn; for the mixer it is held until its start time is known.
    pub(super) fn plug_next(
        pipeline: &gst::Pipeline,
        join: &gst::Element,
        mixed: bool,
        spec: SourceSpec,
        settings: GainSettings,
    ) -> Result<TrackSource, AudioEngineError> {
        let mut source = TrackSource::build(pipeline, spec, settings, true)?;
        if mixed {
            source.hold();
        } else {
            source.preroll_on_its_own();
            if let Err(err) = source.connect(join, 0) {
                source.unplug();
                return Err(err);
            }
        }
        source.start_playing();
        Ok(source)
    }

    /// Makes the prepared track the current one. Returns the track it takes over from, and where
    /// the two overlap if they were on the mixer.
    pub(super) fn promote_next(&mut self) -> Option<(TrackSource, Option<Overlap>)> {
        let next = self.next.take()?;
        self.rejected = None;
        let finished = std::mem::replace(&mut self.current, next.source);
        self.current.unlock_state();
        Some((finished, next.scheduled))
    }

    /// The track `object` (a bus message source) belongs to, if that is not the current one.
    pub(super) fn other_track(&self, object: &gst::Object) -> Option<OtherTrack> {
        let is_from = |source: &TrackSource| source.contains(object);
        if self.next.as_ref().is_some_and(|next| is_from(&next.source)) {
            return Some(OtherTrack::Next);
        }
        let outgoing = self.outgoing.as_ref()?;
        is_from(&outgoing.source).then_some(OtherTrack::Outgoing)
    }

    /// Takes the whole deck out of the pipeline. Returns what the playing source was decoding, so
    /// the deck can be rebuilt.
    pub(super) fn remove(self) -> SourceSpec {
        let spec = self.current.spec().clone();
        if let Some(next) = self.next {
            next.source.unplug();
        }
        if let Some(outgoing) = self.outgoing {
            outgoing.source.unplug();
        }
        self.current.unplug();
        discard(&self.join);
        spec
    }
}

fn add_join(
    graph: &Graph,
    mixed: bool,
) -> Result<(gst::Element, Option<Arc<AtomicU64>>), AudioEngineError> {
    let join = make(if mixed { "audiomixer" } else { "concat" })?;
    graph.pipeline.add(&join)?;
    let output = pad(&join, "src")?;
    output.link(&graph.queue_in_pad)?;
    let position = mixed.then(|| watch_mixer_position(&output));
    if let Err(err) = join.sync_state_with_parent() {
        debug!("sync_state_with_parent info (normal in State::Null): {err:?}");
    }
    Ok((join, position))
}
