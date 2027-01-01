//! Linux audio output sink selection (`pulsesink` → `pipewiresink` → `autoaudiosink`).

use crate::error::AudioEngineError;
use gstreamer as gst;
use gstreamer::prelude::*;
use tracing::{info, warn};

/// Builds the preferred audio output sink:
/// 1. `pulsesink` (pipewire-pulse / PulseAudio) with 200 ms buffer / 10 ms latency for click-free USB DAC playback.
/// 2. `pipewiresink` (native PipeWire fallback).
/// 3. `autoaudiosink` (generic fallback).
pub(in crate::pipeline) fn build_audio_sink() -> Result<gst::Element, AudioEngineError> {
    if let Ok(pulse) = gst::ElementFactory::make("pulsesink")
        .name("sink")
        .property("client-name", "Auralune")
        .property("buffer-time", 200_000i64)
        .property("latency-time", 10_000i64)
        .property("provide-clock", true)
        .build()
    {
        // Without `restore-target`, WirePlumber reuses the last chosen device even when the
        // app asks for the system default. Without `restore-props`, it gives the stream the volume
        // it last had in a system mixer, on top of the one the app's slider applies.
        let stream_props = gst::Structure::builder("application-properties")
            .field("media.role", "music")
            .field("state.restore-target", "false")
            .field("state.restore-props", "false")
            .build();
        pulse.set_property("stream-properties", &stream_props);
        info!(
            "Initialised the PulseAudio / PipeWire-Pulse output (200ms buffer-time, 10ms latency)"
        );
        return Ok(pulse);
    }

    let pw_stream_props = gst::Structure::builder("pipewire-stream-properties")
        .field("media.type", "Audio")
        .field("media.category", "Playback")
        .field("media.role", "Music")
        .field("node.name", "Auralune")
        .field("node.description", "Auralune Music Player")
        .field("application.name", "Auralune")
        .field("state.restore-target", "false")
        .field("state.restore-props", "false")
        .build();

    if let Ok(pw_sink) = gst::ElementFactory::make("pipewiresink")
        .name("sink")
        .property("stream-properties", &pw_stream_props)
        .build()
    {
        info!("Initialised the PipeWire output (role: Music)");
        return Ok(pw_sink);
    }

    warn!("Neither pulsesink nor pipewiresink is available; falling back to autoaudiosink");
    gst::ElementFactory::make("autoaudiosink")
        .name("sink")
        .build()
        .map_err(|_| AudioEngineError::MissingElement("autoaudiosink"))
}

/// None: PulseAudio and PipeWire remember a stream's volume between runs and may link it to the
/// device level, so the user's volume stays in the pipeline.
pub(in crate::pipeline) fn stream_volume(_sink: &gst::Element) -> Option<gst::Element> {
    None
}

/// The sink property that names the target device: `pulsesink` and `pipewiresink` differ, and
/// `autoaudiosink` has none.
pub(in crate::pipeline) fn target_property(sink: &gst::Element) -> Option<&'static str> {
    ["device", "target-object"]
        .into_iter()
        .find(|name| sink.find_property(name).is_some())
}

pub(in crate::pipeline) fn active_output_device(sink: &gst::Element) -> Option<String> {
    sink.find_property("current-device")?;
    sink.property::<Option<String>>("current-device")
        .filter(|name| !name.is_empty())
}

#[cfg(test)]
#[path = "linux_test.rs"]
mod linux_test;
