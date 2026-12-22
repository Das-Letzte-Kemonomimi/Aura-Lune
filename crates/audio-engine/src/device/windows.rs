//! Windows audio output enumeration via GStreamer `DeviceMonitor` (1:1 IDs with `wasapi2sink`).

use crate::error::AudioEngineError;
use domain::device::{AudioCard, AudioSink, AudioSinkKind};
use gstreamer as gst;
use gstreamer::prelude::*;
use std::collections::HashSet;

pub(super) fn list_cards() -> Result<Vec<AudioCard>, AudioEngineError> {
    Ok(Vec::new())
}

pub(super) fn set_card_profile(
    _card_name: &str,
    _profile_name: &str,
) -> Result<(), AudioEngineError> {
    Err(AudioEngineError::Validation(
        "Sound card profiles are only supported on Linux (PipeWire/PulseAudio)".to_string(),
    ))
}

pub(super) fn disable_pro_audio(_card_name: &str) -> Result<String, AudioEngineError> {
    Err(AudioEngineError::Validation(
        "Sound card profiles are only supported on Linux (PipeWire/PulseAudio)".to_string(),
    ))
}

fn device_id_from_props(device: &gst::Device) -> String {
    if let Some(props) = device.properties() {
        for key in ["wasapi2.device.id", "device.strid", "device.id"] {
            if let Ok(val) = props.get::<String>(key) {
                if !val.trim().is_empty() {
                    return val;
                }
            }
        }
    }
    device.display_name().to_string()
}

fn classify_windows_sink(label: &str, props: Option<&gst::Structure>) -> AudioSinkKind {
    let lower = label.to_ascii_lowercase();
    let api_lower = props
        .and_then(|p| p.get::<String>("device.api").ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if lower.contains("virtual") || lower.contains("cable") || lower.contains("voicemeeter") {
        AudioSinkKind::Virtual
    } else if lower.contains("bluetooth")
        || lower.contains("hands-free")
        || lower.contains("airpods")
    {
        AudioSinkKind::Bluetooth
    } else if lower.contains("hdmi") || lower.contains("displayport") || lower.contains("nvidia") {
        AudioSinkKind::Hdmi
    } else if lower.contains("usb") || api_lower.contains("usb") {
        AudioSinkKind::Usb
    } else if lower.contains("speaker")
        || lower.contains("headphone")
        || lower.contains("realtek")
        || lower.contains("analog")
    {
        AudioSinkKind::Analog
    } else {
        AudioSinkKind::Other
    }
}

fn sample_rate_and_format(device: &gst::Device) -> (Option<u32>, Option<String>) {
    let Some(caps) = device.caps() else {
        return (None, None);
    };
    let Some(s) = caps.structure(0) else {
        return (None, None);
    };
    let rate = s
        .get::<i32>("rate")
        .ok()
        .and_then(|r| u32::try_from(r).ok());
    let format = s.get::<String>("format").ok();
    (rate, format)
}

fn query_audio_sinks() -> Vec<(gst::Device, String, bool)> {
    let monitor = gst::DeviceMonitor::new();
    monitor.add_filter(Some("Audio/Sink"), None::<&gst::Caps>);
    if monitor.start().is_err() {
        return Vec::new();
    }
    let devices = monitor.devices();
    monitor.stop();
    devices
        .into_iter()
        .map(|dev| {
            let id = device_id_from_props(&dev);
            let is_default = dev
                .properties()
                .and_then(|p| p.get::<bool>("is-default").ok())
                .unwrap_or(false);
            (dev, id, is_default)
        })
        .collect()
}

pub(super) fn list_sinks() -> Result<Vec<AudioSink>, AudioEngineError> {
    let mut seen = HashSet::new();
    let mut sinks = Vec::new();
    for (device, id, _is_default) in query_audio_sinks() {
        if !seen.insert(id.clone()) {
            continue;
        }
        let label = device.display_name().to_string();
        let props = device.properties();
        let kind = classify_windows_sink(&label, props.as_ref());
        let (sample_rate_hz, sample_format) = sample_rate_and_format(&device);
        let detail = props.and_then(|p| p.get::<String>("device.api").ok());
        sinks.push(AudioSink {
            name: id,
            label,
            detail,
            kind,
            sample_rate_hz,
            sample_format,
        });
    }
    Ok(sinks)
}

pub(super) fn default_sink() -> Option<String> {
    query_audio_sinks()
        .into_iter()
        .find(|(_, _, is_default)| *is_default)
        .map(|(_, id, _)| id)
}

pub(super) fn sink_exists(name: &str) -> bool {
    list_sinks().is_ok_and(|sinks| sinks.iter().any(|s| s.name == name))
}
