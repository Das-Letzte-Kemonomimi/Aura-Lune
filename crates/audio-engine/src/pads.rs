//! Linking the pads a decoder adds while it runs.

use gst::prelude::*;
use gstreamer as gst;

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
