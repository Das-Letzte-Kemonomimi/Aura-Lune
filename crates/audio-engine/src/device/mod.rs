//! Audio device management façade with pure `pactl` parsers tested on all OSes.

use crate::error::AudioEngineError;
use domain::device::{AudioCard, AudioCardProfile, AudioSink, AudioSinkKind, BluetoothCodec};
use std::collections::{HashMap, HashSet};

// Each platform adds its own way to list and switch devices to [`DeviceManager`].
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "windows")]
mod windows;

/// GStreamer's virtual default render device GUID used by `wasapi2`.
pub const WASAPI2_DEFAULT_DEVICE_ID: &str = "{E6327CAD-DCEC-4949-AE8A-991E976A79D2}";

/// Lightweight candidate extracted from GStreamer `DeviceMonitor` on Windows so filtering and
/// default-endpoint matching stay pure and testable on every OS.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WindowsDeviceCandidate {
    pub id: String,
    pub label: String,
    pub api: Option<String>,
    pub is_default: bool,
}

impl WindowsDeviceCandidate {
    fn has_api(&self, api: &str) -> bool {
        self.api
            .as_deref()
            .is_some_and(|a| a.eq_ignore_ascii_case(api))
    }

    fn is_virtual_default(&self) -> bool {
        self.id.eq_ignore_ascii_case(WASAPI2_DEFAULT_DEVICE_ID)
            || (self.is_default
                && self.has_api("wasapi2")
                && !self.id.to_ascii_uppercase().contains("#MMDEVAPI#"))
    }
}

/// Manager for audio output devices and (on Linux) PipeWire/PulseAudio card profiles.
pub struct DeviceManager;

impl DeviceManager {
    /// Whether an output device with this name is connected right now.
    pub fn sink_exists(name: &str) -> bool {
        Self::list_sinks().is_ok_and(|sinks| sinks.iter().any(|s| s.name == name))
    }

    /// Enables Pro Audio mode (the pro-audio profile) on the given sound card.
    pub fn enable_pro_audio(card_name: &str) -> Result<(), AudioEngineError> {
        Self::set_card_profile(card_name, "pro-audio")
    }

    /// Parses the output of `pactl list sinks`.
    pub fn parse_sinks(text: &str) -> Vec<AudioSink> {
        text.split("Sink #").filter_map(parse_sink).collect()
    }

    /// Selects the indices of Windows `Audio/Sink` candidates to expose:
    /// prefers `wasapi2` over legacy `wasapi` (otherwise keeps all), deduplicates by ID,
    /// and hides the virtual default placeholder whenever real hardware endpoints exist.
    pub fn select_windows_sink_indices(candidates: &[WindowsDeviceCandidate]) -> Vec<usize> {
        let preferred_api = ["wasapi2", "wasapi"]
            .into_iter()
            .find(|api| candidates.iter().any(|c| c.has_api(api)));
        let mut seen = HashSet::new();
        let mut filtered: Vec<usize> = (0..candidates.len())
            .filter(|&i| preferred_api.is_none_or(|api| candidates[i].has_api(api)))
            .filter(|&i| seen.insert(candidates[i].id.as_str()))
            .collect();

        let has_real_device = filtered
            .iter()
            .any(|&idx| !candidates[idx].is_virtual_default());
        if has_real_device {
            filtered.retain(|&idx| !candidates[idx].is_virtual_default());
        }
        filtered
    }

    /// Resolves the default Windows sink ID from filtered candidates and an optional MMDevice
    /// endpoint ID (`{0.0.0.00000000}.{guid}`), falling back to `is_default` or the first sink.
    pub fn resolve_windows_default_sink(
        sinks: &[WindowsDeviceCandidate],
        default_endpoint_id: Option<&str>,
    ) -> Option<String> {
        if let Some(endpoint) = default_endpoint_id.filter(|id| !id.trim().is_empty()) {
            let needle = endpoint.to_ascii_lowercase();
            if let Some(matched) = sinks.iter().find(|sink| {
                sink.id.eq_ignore_ascii_case(endpoint)
                    || sink.id.to_ascii_lowercase().contains(&needle)
            }) {
                return Some(matched.id.clone());
            }
        }
        sinks
            .iter()
            .find(|sink| sink.is_default)
            .or_else(|| sinks.first())
            .map(|sink| sink.id.clone())
    }

    /// Parses the output of `pactl list cards`.
    pub fn parse_cards(text: &str) -> Vec<AudioCard> {
        text.split("Card #").filter_map(parse_card).collect()
    }
}

/// Parses one `Card #…` block; `None` when it has no card name.
fn parse_card(block: &str) -> Option<AudioCard> {
    let mut lines = block.trim().lines().map(str::trim);
    let index = lines.next()?.parse().unwrap_or(0);
    let mut name = None;
    let mut description = None;
    let mut active_profile = None;
    let mut profiles = Vec::new();
    let mut in_profiles = false;

    for line in lines {
        if let Some(value) = line.strip_prefix("Name: ") {
            name = Some(value.to_string());
        } else if let Some(value) = line.strip_prefix("device.description = \"") {
            description = value.split_once('"').map(|(text, _)| text.to_string());
        } else if let Some(value) = line.strip_prefix("Active Profile: ") {
            active_profile = Some(value.to_string());
        } else if line == "Profiles:" {
            in_profiles = true;
        } else if line.starts_with("Ports:") {
            in_profiles = false;
        } else if in_profiles && !line.starts_with("Part of profile") {
            profiles.extend(parse_profile(line));
        }
    }

    let name = name?;
    Some(AudioCard {
        index,
        is_bluetooth: name.starts_with("bluez_card"),
        description: description
            .filter(|text| !text.is_empty())
            .unwrap_or_else(|| name.clone()),
        name,
        active_profile,
        profiles,
    })
}

/// Parses `<name>: <description> (sinks: …)`. Names contain colons (`output:analog-stereo`), so the
/// name ends at the first colon *and space*.
fn parse_profile(line: &str) -> Option<AudioCardProfile> {
    let (name, rest) = line.split_once(": ")?;
    let (description, meta) = rest.rsplit_once(" (sinks:").unwrap_or((rest, ""));
    Some(AudioCardProfile {
        name: name.to_string(),
        description: description.to_string(),
        available: !meta.contains("available: no"),
        is_pro_audio: name == "pro-audio",
        bluetooth_codec: BluetoothCodec::from_profile(name, description),
    })
}

/// Parses one `Sink #…` block; `None` when it has no device name.
fn parse_sink(block: &str) -> Option<AudioSink> {
    let mut name = None;
    let mut description = None;
    let mut sample_spec = "";
    let mut active_port = "";
    let mut properties = HashMap::new();

    for line in block.lines().map(str::trim) {
        if let Some(value) = line.strip_prefix("Name: ") {
            name = Some(value.to_string());
        } else if let Some(value) = line.strip_prefix("Description: ") {
            description = Some(value.to_string());
        } else if let Some(value) = line.strip_prefix("Sample Specification: ") {
            sample_spec = value;
        } else if let Some(value) = line.strip_prefix("Active Port: ") {
            active_port = value;
        } else if let Some((key, value)) = line.split_once(" = ") {
            properties.insert(key, value.trim_matches('"'));
        }
    }

    let name = name?;
    let property = |key: &str| properties.get(key).copied().map(str::to_string);
    let label = property("node.nick")
        .or(description)
        .unwrap_or_else(|| name.clone());
    let kind = sink_kind(&name, active_port, &properties);

    // `s32le 2ch 48000Hz`
    let mut spec = sample_spec.split_whitespace();
    let sample_format = spec.next().map(str::to_string);
    let sample_rate_hz = spec.find_map(|part| part.strip_suffix("Hz")?.parse().ok());

    Some(AudioSink {
        label,
        detail: property("device.profile.description"),
        kind,
        sample_rate_hz,
        sample_format,
        name,
    })
}

fn sink_kind(name: &str, active_port: &str, properties: &HashMap<&str, &str>) -> AudioSinkKind {
    let property = |key: &str| properties.get(key).copied().unwrap_or_default();

    if property("node.virtual") == "true" {
        AudioSinkKind::Virtual
    } else if property("device.api").starts_with("bluez") || name.starts_with("bluez_") {
        AudioSinkKind::Bluetooth
    } else if active_port.starts_with("hdmi") || name.contains("hdmi") {
        AudioSinkKind::Hdmi
    } else if property("device.bus") == "usb" {
        AudioSinkKind::Usb
    } else if property("device.api") == "alsa" {
        AudioSinkKind::Analog
    } else {
        AudioSinkKind::Other
    }
}
