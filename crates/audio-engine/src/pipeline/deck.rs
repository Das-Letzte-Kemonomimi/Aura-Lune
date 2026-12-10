//! The decoders feeding the pipeline: one source per track, chained through `concat`.
//!
//! ```text
//! source (current): uridecodebin ! identity ─┐
//!                                            ├─ concat ─ queue_in ─ …
//! source (next):    uridecodebin ! identity ─┘
//! ```
//!
//! `concat` forwards one input at a time. On the last buffer of the current source it switches to
//! the next one and continues the same timeline, so the output never stops.

use super::*;

/// What a source decodes.
#[derive(Debug, Clone)]
pub(super) struct SourceSpec {
    pub(super) resolved: ResolvedSourceUri,
    /// Resolved from an `auralune-provider://` URI.
    pub(super) provider: bool,
}

impl SourceSpec {
    pub(super) fn local(uri: String) -> Self {
        Self {
            resolved: ResolvedSourceUri::from_uri(uri),
            provider: false,
        }
    }

    /// Only plain local files are chained gaplessly; streams can stall or expire.
    pub(super) fn is_local_file(&self) -> bool {
        !self.provider && self.resolved.uri.starts_with("file://")
    }
}

/// What the streaming thread has reported about a source, readable without a lock.
#[derive(Default)]
struct StreamMarks {
    /// Group id of the stream. The bus `StreamStart` message carries it when the output gets there.
    group: OnceLock<gst::GroupId>,
    /// The decoder has delivered everything (cleared again by a flushing seek).
    ended: AtomicBool,
}

/// One track's decoder: `uridecodebin ! identity` in a bin with a single `src` pad.
pub(super) struct TrackSource {
    bin: gst::Bin,
    /// The `concat` input it feeds.
    input: gst::Pad,
    spec: SourceSpec,
    marks: Arc<StreamMarks>,
}

impl TrackSource {
    /// Builds the decoder for `spec`, adds it to the pipeline and connects it to a new `concat`
    /// input. With `in_background` the pipeline is already playing, so the bin has to preroll
    /// without pulling the whole pipeline back to `Paused`.
    fn plug(
        pipeline: &gst::Pipeline,
        concat: &gst::Element,
        spec: SourceSpec,
        in_background: bool,
    ) -> Result<Self, AudioEngineError> {
        let decoder = build_decoder(&spec)?;
        let relay = gst::ElementFactory::make("identity")
            .build()
            .map_err(|_| AudioEngineError::MissingElement("identity"))?;
        let bin = gst::Bin::new();
        bin.add_many([&decoder, &relay])?;

        let relay_sink = relay
            .static_pad("sink")
            .ok_or(AudioEngineError::MissingElement("identity.sink"))?;
        decoder.connect_pad_added(move |_, pad| link_audio_pad(pad, &relay_sink));

        let relay_src = relay
            .static_pad("src")
            .ok_or(AudioEngineError::MissingElement("identity.src"))?;
        let output = gst::GhostPad::builder_with_target(&relay_src)?
            .name("src")
            .build();
        bin.add_pad(&output)?;

        let marks = Arc::new(StreamMarks::default());
        watch_stream(output.upcast_ref(), Arc::clone(&marks));
        if in_background {
            bin.set_property("async-handling", true);
        }

        pipeline.add(&bin)?;
        let Some(input) = concat.request_pad_simple("sink_%u") else {
            let _ = pipeline.remove(&bin);
            return Err(AudioEngineError::MissingElement("concat.sink_%u"));
        };
        let source = Self {
            bin,
            input,
            spec,
            marks,
        };
        if let Err(err) = output.link(&source.input) {
            source.unplug(pipeline, concat);
            return Err(err.into());
        }
        if let Err(err) = source.bin.sync_state_with_parent() {
            debug!("sync_state_with_parent info (normal in State::Null): {err:?}");
        }
        Ok(source)
    }

    /// Disconnects and removes the source. Releasing the input first wakes a decoder thread that
    /// is waiting inside `concat` for its turn.
    pub(super) fn unplug(self, pipeline: &gst::Pipeline, concat: &gst::Element) {
        concat.release_request_pad(&self.input);
        let _ = self.bin.set_state(gst::State::Null);
        let _ = pipeline.remove(&self.bin);
    }

    pub(super) fn spec(&self) -> &SourceSpec {
        &self.spec
    }

    /// Whether the decoder has delivered its last buffer, so `concat` has moved past it.
    pub(super) fn has_ended(&self) -> bool {
        self.marks.ended.load(Ordering::Acquire)
    }

    pub(super) fn is_stream(&self, group: gst::GroupId) -> bool {
        self.marks.group.get() == Some(&group)
    }

    /// Whether `object` (a bus message source) is part of this source.
    pub(super) fn contains(&self, object: &gst::Object) -> bool {
        object == self.bin.upcast_ref::<gst::Object>() || object.has_as_ancestor(&self.bin)
    }

    /// Duration of this track. A pipeline query would reach whichever source `concat` forwards.
    pub(super) fn duration(&self) -> Option<Duration> {
        let pad = self.bin.static_pad("src")?;
        let mut query = gst::query::Duration::new(gst::Format::Time);
        if !pad.query(&mut query) {
            return None;
        }
        match query.result() {
            gst::GenericFormattedValue::Time(Some(t)) => Some(Duration::from_nanos(t.nseconds())),
            _ => None,
        }
    }
}

/// The track prepared to follow the current one.
pub(super) struct PreparedNext {
    pub(super) source: TrackSource,
    pub(super) following: gapless::Following,
}

/// `concat` with the playing source and, near the end of a track, the prepared next one.
pub(super) struct Deck {
    pub(super) concat: gst::Element,
    pub(super) current: TrackSource,
    pub(super) next: Option<PreparedNext>,
    /// A follower that failed to decode; it is left to the normal end-of-track handling.
    pub(super) rejected: Option<gapless::Following>,
}

impl Deck {
    /// Builds a deck playing `spec` into `queue_in`.
    pub(super) fn new(
        pipeline: &gst::Pipeline,
        queue_in_pad: &gst::Pad,
        spec: SourceSpec,
    ) -> Result<Self, AudioEngineError> {
        let concat = gst::ElementFactory::make("concat")
            .build()
            .map_err(|_| AudioEngineError::MissingElement("concat"))?;
        pipeline.add(&concat)?;
        concat
            .static_pad("src")
            .ok_or(AudioEngineError::MissingElement("concat.src"))?
            .link(queue_in_pad)?;
        if let Err(err) = concat.sync_state_with_parent() {
            debug!("sync_state_with_parent info (normal in State::Null): {err:?}");
        }
        let current = TrackSource::plug(pipeline, &concat, spec, false)?;
        Ok(Self {
            concat,
            current,
            next: None,
            rejected: None,
        })
    }

    /// Plugs in the decoder of the next track while the current one plays.
    pub(super) fn plug_next(
        pipeline: &gst::Pipeline,
        concat: &gst::Element,
        spec: SourceSpec,
    ) -> Result<TrackSource, AudioEngineError> {
        TrackSource::plug(pipeline, concat, spec, true)
    }

    /// Takes the whole deck out of the pipeline, which must be in `Null`. Returns what the playing
    /// source was decoding, so the deck can be rebuilt.
    pub(super) fn remove(self, pipeline: &gst::Pipeline) -> SourceSpec {
        let spec = self.current.spec.clone();
        if let Some(next) = self.next {
            next.source.unplug(pipeline, &self.concat);
        }
        self.current.unplug(pipeline, &self.concat);
        let _ = self.concat.set_state(gst::State::Null);
        let _ = pipeline.remove(&self.concat);
        spec
    }
}

fn build_decoder(spec: &SourceSpec) -> Result<gst::Element, AudioEngineError> {
    let decoder = gst::ElementFactory::make("uridecodebin")
        .property("uri", &spec.resolved.uri)
        .build()
        .map_err(|_| AudioEngineError::MissingElement("uridecodebin"))?;

    let provider = spec.provider;
    let user_agent = spec.resolved.user_agent.clone();
    let headers = spec.resolved.headers.clone();
    if !provider && user_agent.is_none() && headers.is_empty() {
        return Ok(decoder);
    }
    decoder.connect("source-setup", false, move |values| {
        let src = values.get(1)?.get::<gst::Element>().ok()?;
        if provider && src.find_property("iradio-mode").is_some() {
            src.set_property("iradio-mode", false);
        }
        if src.find_property("location-trusted").is_some() {
            src.set_property("location-trusted", true);
        }
        if let Some(ref ua) = user_agent {
            if src.find_property("user-agent").is_some() {
                src.set_property("user-agent", ua.as_str());
            }
        }
        if !headers.is_empty() && src.find_property("extra-headers").is_some() {
            let mut extra = gst::Structure::new_empty("extra-headers");
            for (key, value) in &headers {
                extra.set(key.as_str(), value.as_str());
            }
            src.set_property("extra-headers", &extra);
        }
        None
    });
    Ok(decoder)
}

/// Connects the decoder's audio stream (other streams, such as cover art, stay unconnected).
fn link_audio_pad(pad: &gst::Pad, sink: &gst::Pad) {
    let caps = pad.current_caps().unwrap_or_else(|| pad.query_caps(None));
    if !caps
        .structure(0)
        .is_some_and(|s| s.name().starts_with("audio/"))
    {
        return;
    }
    if let Some(peer) = sink.peer() {
        let _ = peer.unlink(sink);
    }
    match pad.link(sink) {
        Ok(_) => debug!("Linked the decoded audio stream"),
        Err(err) => error!("Failed to link the decodebin audio stream: {err:?}"),
    }
}

/// Records the stream's group id and end of stream. Runs on the streaming thread: atomics only.
fn watch_stream(pad: &gst::Pad, marks: Arc<StreamMarks>) {
    pad.add_probe(
        gst::PadProbeType::EVENT_DOWNSTREAM | gst::PadProbeType::EVENT_FLUSH,
        move |_, info| {
            if let Some(event) = info.event() {
                match event.view() {
                    gst::EventView::StreamStart(start) => {
                        if let Some(group) = start.group_id() {
                            let _ = marks.group.set(group);
                        }
                    }
                    gst::EventView::Eos(..) => marks.ended.store(true, Ordering::Release),
                    gst::EventView::FlushStop(..) => marks.ended.store(false, Ordering::Release),
                    _ => {}
                }
            }
            gst::PadProbeReturn::Ok
        },
    );
}
