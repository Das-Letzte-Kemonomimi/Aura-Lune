//! Building GStreamer elements, and linking the pads a decoder adds while it runs.

use crate::error::AudioEngineError;
use gst::element_factory::ElementBuilder;
use gst::glib;
use gst::prelude::*;
use gstreamer as gst;
use gstreamer_base::prelude::BaseTransformExt;
use std::time::Duration;

/// Builds an element with the name and properties that `configure` sets.
pub(crate) fn make_with<'a>(
    factory: &'static str,
    configure: impl FnOnce(ElementBuilder<'a>) -> ElementBuilder<'a>,
) -> Result<gst::Element, AudioEngineError> {
    configure(gst::ElementFactory::make(factory))
        .build()
        .map_err(|_| AudioEngineError::MissingElement(factory))
}

pub(crate) fn make(factory: &'static str) -> Result<gst::Element, AudioEngineError> {
    make_with(factory, |builder| builder)
}

/// A `capsfilter` that only lets interleaved 32-bit float audio through.
pub(crate) fn make_f32_filter() -> Result<gst::Element, AudioEngineError> {
    let caps = gst::Caps::builder("audio/x-raw")
        .field("format", "F32LE")
        .field("layout", "interleaved")
        .build();
    make_with("capsfilter", |filter| filter.property("caps", caps))
}

/// The `name` pad of an element that always has one.
pub(crate) fn pad(element: &gst::Element, name: &str) -> Result<gst::Pad, AudioEngineError> {
    element.static_pad(name).ok_or_else(|| {
        AudioEngineError::ElementLink(format!("{} has no {name} pad", element.name()))
    })
}

/// Links `elements` one after the other; `chain` names them in the error.
pub(crate) fn link_chain<'a>(
    elements: impl IntoIterator<Item = &'a gst::Element>,
    chain: &str,
) -> Result<(), AudioEngineError> {
    gst::Element::link_many(elements).map_err(|_| AudioEngineError::ElementLink(chain.to_string()))
}

/// Lets the audio pass a filter untouched, or has it filtered again.
pub(crate) fn set_passthrough(element: &gst::Element, passthrough: bool) {
    if let Some(transform) = element.downcast_ref::<gstreamer_base::BaseTransform>() {
        transform.set_passthrough(passthrough);
    }
}

/// Shuts `element` down and takes it out of a pipeline that may be playing.
///
/// The state is locked first: a pipeline still on its way to `Playing` would otherwise start the
/// element again before it is removed, and dropping the last reference to a removed element that
/// is still running deadlocks the dropping thread.
pub(crate) fn discard(element: &impl IsA<gst::Element>) {
    let element = element.upcast_ref::<gst::Element>();
    element.set_locked_state(true);
    let _ = element.set_state(gst::State::Null);
    if let Some(bin) = element.parent().and_downcast::<gst::Bin>() {
        let _ = bin.remove(element);
    }
}

/// A pipeline that is shut down when it is dropped.
pub(crate) struct RunningPipeline(pub(crate) gst::Pipeline);

impl std::ops::Deref for RunningPipeline {
    type Target = gst::Pipeline;

    fn deref(&self) -> &gst::Pipeline {
        &self.0
    }
}

impl Drop for RunningPipeline {
    fn drop(&mut self) {
        let _ = self.0.set_state(gst::State::Null);
    }
}

pub(crate) fn clock_time(time: Duration) -> gst::ClockTime {
    gst::ClockTime::from_nseconds(time.as_nanos() as u64)
}

/// Jumps to the keyframe at `to` and drops what is buffered.
pub(crate) fn flush_seek(
    element: &impl IsA<gst::Element>,
    to: Duration,
) -> Result<(), glib::BoolError> {
    let flags = gst::SeekFlags::FLUSH | gst::SeekFlags::KEY_UNIT;
    element.seek_simple(flags, clock_time(to))
}

/// Whether the pad carries sound. Decoders also offer cover art and other streams.
pub(crate) fn is_audio_pad(pad: &gst::Pad) -> bool {
    let caps = pad.current_caps().unwrap_or_else(|| pad.query_caps(None));
    caps.structure(0)
        .is_some_and(|s| s.name().starts_with("audio/"))
}

/// Links the first audio stream `decoder` finds to `sink`; the others stay unconnected.
pub(crate) fn connect_audio_pad(decoder: &gst::Element, sink: gst::Pad) {
    decoder.connect_pad_added(move |_, pad| {
        if sink.is_linked() || !is_audio_pad(pad) {
            return;
        }
        if let Err(err) = pad.link(&sink) {
            tracing::error!("Failed to link the decoded audio stream: {err:?}");
        }
    });
}
