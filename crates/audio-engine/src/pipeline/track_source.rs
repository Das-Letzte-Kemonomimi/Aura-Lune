//! One track's decoder: a bin with a single `src` pad, with its own ReplayGain and fade.

use super::envelope::{Fade, FadeControl, install_fade};
use super::track_gain::{GainSettings, TrackGain};
use super::*;
use gstreamer_audio as gst_audio;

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

    /// Only plain local files are joined to each other; streams can stall or expire.
    pub(super) fn is_local_file(&self) -> bool {
        !self.provider && self.resolved.uri.starts_with("file://")
    }

    fn known_gain(&self) -> Option<(f64, Option<f64>)> {
        self.resolved
            .replaygain_track_gain_db
            .map(|gain_db| (gain_db, self.resolved.replaygain_track_peak))
    }
}

/// What the streaming thread has reported about a source, readable without a lock.
#[derive(Default)]
struct StreamMarks {
    /// Group id of the stream. The bus `StreamStart` message carries it when the output gets there.
    group: OnceLock<gst::GroupId>,
    /// The decoder has delivered everything (cleared again by a flushing seek).
    ended: AtomicBool,
    /// A held-back source has its first buffer waiting.
    ready: AtomicBool,
}

/// One track's decoder in a bin with a single `src` pad.
pub(super) struct TrackSource {
    bin: gst::Bin,
    output: gst::Pad,
    /// Where the decoder's pad arrives, before the conversion to `F32LE`.
    decoded: gst::Pad,
    /// The join input it feeds; `None` while it is held back.
    input: Option<gst::Pad>,
    /// The probe holding the first buffer back until the source joins.
    hold: Option<gst::PadProbeId>,
    spec: SourceSpec,
    marks: Arc<StreamMarks>,
    fade: FadeControl,
    gain: TrackGain,
}

impl TrackSource {
    /// Builds the decoder for `spec` and adds it to the pipeline, not yet joined or started.
    ///
    /// When `locked` is `true`, the bin's state is locked before adding it to `pipeline`, so
    /// parent state transitions skip it and cannot race with `discard` or return `ASYNC` to the
    /// pipeline while it prerolls.
    pub(super) fn build(
        pipeline: &gst::Pipeline,
        spec: SourceSpec,
        settings: GainSettings,
        locked: bool,
    ) -> Result<Self, AudioEngineError> {
        let make = |factory: &'static str| {
            gst::ElementFactory::make(factory)
                .build()
                .map_err(|_| AudioEngineError::MissingElement(factory))
        };
        let decoder = build_decoder(&spec)?;
        let convert = make("audioconvert")?;
        // One sample format for every source: the fade and the mixer both work in F32LE.
        let format = gst::ElementFactory::make("capsfilter")
            .property(
                "caps",
                gst::Caps::builder("audio/x-raw")
                    .field("format", "F32LE")
                    .field("layout", "interleaved")
                    .build(),
            )
            .build()
            .map_err(|_| AudioEngineError::MissingElement("capsfilter"))?;
        let gain = TrackGain::new(spec.known_gain(), settings)?;
        let relay = make("identity")?;
        let bin = gst::Bin::new();
        bin.add_many([&decoder, &convert, &format, gain.element(), &relay])?;
        gst::Element::link_many([&convert, &format, gain.element(), &relay])
            .map_err(|_| AudioEngineError::ElementLink("Failed to link a track source".into()))?;

        let convert_sink = convert
            .static_pad("sink")
            .ok_or(AudioEngineError::MissingElement("audioconvert.sink"))?;
        let decoded = convert_sink.clone();
        decoder.connect_pad_added(move |_, pad| link_audio_pad(pad, &convert_sink));

        let relay_src = relay
            .static_pad("src")
            .ok_or(AudioEngineError::MissingElement("identity.src"))?;
        let output: gst::Pad = gst::GhostPad::builder_with_target(&relay_src)?
            .name("src")
            .build()
            .upcast();
        bin.add_pad(&output)?;

        let marks = Arc::new(StreamMarks::default());
        watch_stream(&output, Arc::clone(&marks));
        let fade: FadeControl = Arc::default();
        install_fade(&output, Arc::clone(&fade));

        if locked {
            bin.set_locked_state(true);
        }
        pipeline.add(&bin)?;
        Ok(Self {
            bin,
            output,
            decoded,
            input: None,
            hold: None,
            spec,
            marks,
            fade,
            gain,
        })
    }

    /// Connects the source to a new input of `join`, starting `offset_ns` into its timeline.
    pub(super) fn connect(
        &mut self,
        join: &gst::Element,
        offset_ns: u64,
    ) -> Result<(), AudioEngineError> {
        let input = join
            .request_pad_simple("sink_%u")
            .ok_or(AudioEngineError::MissingElement("join.sink_%u"))?;
        // GStreamer only applies offsets reliably on source pads.
        self.output
            .set_offset(i64::try_from(offset_ns).unwrap_or(i64::MAX));
        if let Err(err) = self.output.link(&input) {
            join.release_request_pad(&input);
            return Err(err.into());
        }
        self.input = Some(input);
        Ok(())
    }

    /// Keeps the first decoded buffer waiting, so the source can preroll before it joins.
    pub(super) fn hold(&mut self) {
        self.preroll_on_its_own();
        let marks = Arc::clone(&self.marks);
        self.hold = self.output.add_probe(
            gst::PadProbeType::BLOCK | gst::PadProbeType::BUFFER,
            move |_, _| {
                marks.ready.store(true, Ordering::Release);
                gst::PadProbeReturn::Ok
            },
        );
    }

    /// Lets a held source flow. Connect it first.
    pub(super) fn release(&mut self) {
        if let Some(probe) = self.hold.take() {
            self.output.remove_probe(probe);
        }
    }

    /// The pipeline may already be playing, so the bin has to preroll without pulling the whole
    /// pipeline back to `Paused`.
    pub(super) fn preroll_on_its_own(&self) {
        self.bin.set_property("async-handling", true);
    }

    pub(super) fn start(&self) {
        if let Err(err) = self.bin.sync_state_with_parent() {
            debug!("sync_state_with_parent info (normal in State::Null): {err:?}");
        }
    }

    /// Transitions a state-locked prepared source directly to `Playing`.
    pub(super) fn start_playing(&self) {
        if let Err(err) = self.bin.set_state(gst::State::Playing) {
            debug!("Failed to start prepared track source: {err:?}");
        }
    }

    /// Unlocks the bin so it follows parent pipeline state transitions again.
    pub(super) fn unlock_state(&self) {
        self.bin.set_locked_state(false);
    }

    pub(super) fn bin(&self) -> gst::Bin {
        self.bin.clone()
    }

    /// Disconnects and removes the source. Releasing the input first wakes a decoder thread that
    /// is waiting inside the join for its turn.
    pub(super) fn unplug(self, pipeline: &gst::Pipeline, join: &gst::Element) {
        if let Some(input) = &self.input {
            // The decoder may push once more after the input is gone. Pushing into nothing is an
            // error that marks the whole pipeline as failed (the next seek would never resume),
            // so from here on its data is thrown away.
            self.output.add_probe(
                gst::PadProbeType::BUFFER | gst::PadProbeType::BUFFER_LIST,
                |_, _| gst::PadProbeReturn::Drop,
            );
            join.release_request_pad(input);
        }
        discard(pipeline, self.bin.upcast_ref());
    }

    pub(super) fn spec(&self) -> &SourceSpec {
        &self.spec
    }

    pub(super) fn gain(&self) -> &TrackGain {
        &self.gain
    }

    /// Rises from silence over the first `length` of the track; zero removes the fade-in.
    /// Fades are changed only under `source_lock`.
    pub(super) fn set_fade_in(&self, length: Duration) {
        self.fade.update(|fade| Fade {
            in_ns: length.as_nanos() as u64,
            ..fade
        });
    }

    /// Falls to silence over `length`, starting at media time `from`; zero removes the fade-out.
    pub(super) fn set_fade_out(&self, from: Duration, length: Duration) {
        self.fade.update(|fade| Fade {
            out_from_ns: from.as_nanos() as u64,
            out_ns: length.as_nanos() as u64,
            ..fade
        });
    }

    /// Moves the source back to the start of the join's timeline, before a flushing seek.
    pub(super) fn reset_offset(&self) {
        self.output.set_offset(0);
    }

    /// Whether a held source has decoded its first buffer.
    pub(super) fn is_ready(&self) -> bool {
        self.marks.ready.load(Ordering::Acquire)
    }

    /// Whether the decoder has delivered its last buffer, so the join has all of it.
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

    /// Duration of this track. A pipeline query would reach whichever source the join asks.
    pub(super) fn duration(&self) -> Option<Duration> {
        let mut query = gst::query::Duration::new(gst::Format::Time);
        if !self.output.query(&mut query) {
            return None;
        }
        match query.result() {
            gst::GenericFormattedValue::Time(Some(t)) => Some(Duration::from_nanos(t.nseconds())),
            _ => None,
        }
    }

    pub(super) fn is_seekable(&self) -> bool {
        let mut query = gst::query::Seeking::new(gst::Format::Time);
        self.output.query(&mut query) && query.result().0
    }

    /// Sample rate and channel count, once decoding has started.
    pub(super) fn format(&self) -> Option<(i32, i32)> {
        let caps = self.output.current_caps()?;
        let s = caps.structure(0)?;
        Some((s.get("rate").ok()?, s.get("channels").ok()?))
    }

    /// What the decoder delivers, in the file's own sample format.
    pub(super) fn decoded_info(&self) -> Option<gst_audio::AudioInfo> {
        let caps = self.decoded.current_caps()?;
        gst_audio::AudioInfo::from_caps(&caps).ok()
    }

    /// When the mixer reaches this track's media time `at`, in nanoseconds of running time.
    pub(super) fn running_time_of(&self, at: Duration) -> Option<u64> {
        let event = self.output.sticky_event::<gst::event::Segment>(0)?;
        let segment = event.segment().downcast_ref::<gst::ClockTime>()?;
        let nanos = |t: Option<gst::ClockTime>| t.map_or(0, |t| t.nseconds());
        let own = u64::try_from(at.as_nanos())
            .ok()?
            .saturating_sub(nanos(segment.start()))
            + nanos(segment.base());
        Some(own.saturating_add_signed(self.output.offset()))
    }

    /// Seeks this source alone, before it is connected.
    pub(super) fn seek_held(&self, to: Duration) -> bool {
        self.output.send_event(gst::event::Seek::new(
            1.0,
            gst::SeekFlags::FLUSH | gst::SeekFlags::ACCURATE,
            gst::SeekType::Set,
            gst::ClockTime::from_nseconds(to.as_nanos() as u64),
            gst::SeekType::None,
            gst::ClockTime::NONE,
        ))
    }
}

/// Shuts `element` down and takes it out of a pipeline that may be playing.
///
/// The state is locked first: a pipeline still on its way to `Playing` would otherwise start the
/// element again before it is removed, and dropping the last reference to a removed element that
/// is still running deadlocks the dropping thread.
pub(super) fn discard(pipeline: &gst::Pipeline, element: &gst::Element) {
    element.set_locked_state(true);
    let _ = element.set_state(gst::State::Null);
    let _ = pipeline.remove(element);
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
        if let Some(ref ua) = user_agent
            && src.find_property("user-agent").is_some()
        {
            src.set_property("user-agent", ua.as_str());
        }
        // The source repeats extra headers, such as a server's token, to every host it is
        // redirected to. The resolver has followed the redirects already, so it follows none.
        if !headers.is_empty()
            && src.find_property("extra-headers").is_some()
            && src.find_property("automatic-redirect").is_some()
        {
            src.set_property("automatic-redirect", false);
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

/// Connects the decoder's audio stream, the first one of a file that has several. A decoder that
/// starts over adds its pad again, which then takes the place of the old one.
fn link_audio_pad(pad: &gst::Pad, sink: &gst::Pad) {
    if !crate::pads::is_audio_pad(pad) {
        return;
    }
    if let Some(peer) = sink.peer() {
        // Pads are deactivated when their decoder stops, so this one is still in use.
        if peer.is_active() {
            debug!("Ignoring another audio stream of the same file");
            return;
        }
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
                    gst::EventView::FlushStop(..) => {
                        marks.ended.store(false, Ordering::Release);
                        marks.ready.store(false, Ordering::Release);
                    }
                    _ => {}
                }
            }
            gst::PadProbeReturn::Ok
        },
    );
}
