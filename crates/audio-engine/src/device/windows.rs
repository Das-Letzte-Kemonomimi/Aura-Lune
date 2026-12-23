//! Windows audio output enumeration via GStreamer `DeviceMonitor` (1:1 IDs with `wasapi2sink`).

use super::{DeviceManager, WindowsDeviceCandidate};
use crate::error::AudioEngineError;
use domain::device::{AudioCard, AudioSink, AudioSinkKind};
use gstreamer as gst;
use gstreamer::prelude::*;
use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
use windows::Win32::Media::Audio::{eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
    COINIT_MULTITHREADED,
};

struct ComGuard(bool);

impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: Paired with a successful `CoInitializeEx` on this same thread.
            unsafe { CoUninitialize() };
        }
    }
}

fn default_windows_endpoint_id() -> Option<String> {
    // SAFETY: Standard thread-local COM initialization for Core Audio enumeration.
    let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    let _guard = if hr.is_ok() {
        ComGuard(true)
    } else if hr == RPC_E_CHANGED_MODE {
        ComGuard(false)
    } else {
        return None;
    };

    // SAFETY: COM is initialized on this thread; `CoTaskMemFree` releases the `PWSTR` returned by `GetId`.
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
        let device = enumerator
            .GetDefaultAudioEndpoint(eRender, eMultimedia)
            .ok()?;
        let raw_id = device.GetId().ok()?;
        let id = raw_id.to_string().ok();
        CoTaskMemFree(Some(raw_id.0.cast()));
        id
    }
}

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
    } else if lower.contains("hdmi")
        || lower.contains("displayport")
        || lower.contains("nvidia")
        || lower.contains("amd high definition audio")
    {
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

fn query_audio_sinks() -> Vec<(gst::Device, WindowsDeviceCandidate)> {
    let _ = gst::init();
    let monitor = gst::DeviceMonitor::new();
    monitor.add_filter(Some("Audio/Sink"), None::<&gst::Caps>);
    if monitor.start().is_err() {
        return Vec::new();
    }
    let devices = monitor.devices();
    monitor.stop();
    let raw: Vec<(gst::Device, WindowsDeviceCandidate)> = devices
        .into_iter()
        .map(|dev| {
            let id = device_id_from_props(&dev);
            let label = dev.display_name().to_string();
            let props = dev.properties();
            let api = props
                .as_ref()
                .and_then(|p| p.get::<String>("device.api").ok());
            let is_default = props
                .as_ref()
                .and_then(|p| {
                    p.get::<bool>("device.default")
                        .ok()
                        .or_else(|| p.get::<bool>("is-default").ok())
                })
                .unwrap_or(false);
            let candidate = WindowsDeviceCandidate {
                id,
                label,
                api,
                is_default,
            };
            (dev, candidate)
        })
        .collect();
    let candidates: Vec<WindowsDeviceCandidate> = raw.iter().map(|(_, c)| c.clone()).collect();
    let selected = DeviceManager::select_windows_sink_indices(&candidates);
    selected.into_iter().map(|idx| raw[idx].clone()).collect()
}

pub(super) fn list_sinks() -> Result<Vec<AudioSink>, AudioEngineError> {
    let mut sinks = Vec::new();
    for (device, candidate) in query_audio_sinks() {
        let props = device.properties();
        let kind = classify_windows_sink(&candidate.label, props.as_ref());
        let (sample_rate_hz, sample_format) = sample_rate_and_format(&device);
        sinks.push(AudioSink {
            name: candidate.id,
            label: candidate.label,
            detail: candidate.api,
            kind,
            sample_rate_hz,
            sample_format,
        });
    }
    Ok(sinks)
}

pub(super) fn default_sink() -> Option<String> {
    let candidates: Vec<WindowsDeviceCandidate> = query_audio_sinks()
        .into_iter()
        .map(|(_, candidate)| candidate)
        .collect();
    DeviceManager::resolve_windows_default_sink(
        &candidates,
        default_windows_endpoint_id().as_deref(),
    )
}

pub(super) fn sink_exists(name: &str) -> bool {
    list_sinks().is_ok_and(|sinks| sinks.iter().any(|s| s.name == name))
}
