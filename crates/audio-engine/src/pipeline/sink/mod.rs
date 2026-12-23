//! Platform audio sink selection façade.

use crate::error::AudioEngineError;
use gstreamer as gst;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

pub(super) fn build_audio_sink() -> Result<gst::Element, AudioEngineError> {
    imp::build_audio_sink()
}

/// The sink itself when its `volume` property acts after its own buffer, so a change is heard at
/// once. `None` means the pipeline's volume element has to apply the user's volume.
pub(super) fn stream_volume(sink: &gst::Element) -> Option<gst::Element> {
    imp::stream_volume(sink)
}

pub(super) fn target_property(sink: &gst::Element) -> Option<&'static str> {
    imp::target_property(sink)
}

pub(super) fn active_output_device(sink: &gst::Element) -> Option<String> {
    imp::active_output_device(sink)
}
