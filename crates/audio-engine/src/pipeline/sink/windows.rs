//! Windows audio output sink selection (`wasapi2sink` → `wasapisink` → `autoaudiosink`).

use crate::device::DeviceManager;
use crate::error::AudioEngineError;
use gstreamer as gst;
use gstreamer::prelude::*;
use tracing::{info, warn};

pub(super) fn build_audio_sink() -> Result<gst::Element, AudioEngineError> {
    if let Ok(sink) = gst::ElementFactory::make("wasapi2sink")
        .name("sink")
        .build()
    {
        if sink.find_property("low-latency").is_some() {
            sink.set_property("low-latency", false);
        }
        if sink.find_property("buffer-time").is_some() {
            sink.set_property("buffer-time", 200_000i64);
        }
        if sink.find_property("latency-time").is_some() {
            sink.set_property("latency-time", 10_000i64);
        }
        info!("Initialised the WASAPI2 shared-mode output");
        return Ok(sink);
    }

    if let Ok(sink) = gst::ElementFactory::make("wasapisink").name("sink").build() {
        if sink.find_property("buffer-time").is_some() {
            sink.set_property("buffer-time", 200_000i64);
        }
        if sink.find_property("latency-time").is_some() {
            sink.set_property("latency-time", 10_000i64);
        }
        info!("Initialised the legacy WASAPI output");
        return Ok(sink);
    }

    warn!("Neither wasapi2sink nor wasapisink is available; falling back to autoaudiosink");
    gst::ElementFactory::make("autoaudiosink")
        .name("sink")
        .build()
        .map_err(|_| AudioEngineError::MissingElement("autoaudiosink"))
}

pub(super) fn target_property(sink: &gst::Element) -> Option<&'static str> {
    sink.find_property("device").map(|_| "device")
}

pub(super) fn active_output_device(sink: &gst::Element) -> Option<String> {
    if sink.find_property("device").is_some() {
        if let Some(dev) = sink
            .property::<Option<String>>("device")
            .filter(|name| !name.is_empty())
        {
            return Some(dev);
        }
    }
    DeviceManager::default_sink()
}
