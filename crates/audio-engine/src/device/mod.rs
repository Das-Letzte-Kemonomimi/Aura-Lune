//! Audio device management façade with pure `pactl` parsers tested on all OSes.

use crate::error::AudioEngineError;
use domain::device::{AudioCard, AudioCardProfile, AudioSink, AudioSinkKind, BluetoothCodec};
use std::collections::{HashMap, HashSet};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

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
    fn is_virtual_default(&self) -> bool {
        self.id.eq_ignore_ascii_case(WASAPI2_DEFAULT_DEVICE_ID)
            || (self.is_default
                && self
                    .api
                    .as_deref()
                    .is_some_and(|a| a.eq_ignore_ascii_case("wasapi2"))
                && !self.id.to_ascii_uppercase().contains("#MMDEVAPI#"))
    }
}

/// Manager for audio output devices and (on Linux) PipeWire/PulseAudio card profiles.
pub struct DeviceManager;

impl DeviceManager {
    /// Lists every detected sound card and its profiles.
    pub fn list_cards() -> Result<Vec<AudioCard>, AudioEngineError> {
        imp::list_cards()
    }

    /// Lists the output devices playback can be sent to.
    pub fn list_sinks() -> Result<Vec<AudioSink>, AudioEngineError> {
        imp::list_sinks()
    }

    /// Name of the system's default output device, if the sound server reports one.
    pub fn default_sink() -> Option<String> {
        imp::default_sink()
    }

    /// Whether an output device with this name is connected right now.
    pub fn sink_exists(name: &str) -> bool {
        imp::sink_exists(name)
    }

    /// Switches a sound card's profile (e.g. to pro-audio or a Bluetooth codec).
    pub fn set_card_profile(card_name: &str, profile_name: &str) -> Result<(), AudioEngineError> {
        imp::set_card_profile(card_name, profile_name)
    }

    /// Switches the Bluetooth codec profile on the given Bluetooth card.
    pub fn set_bluetooth_codec(
        card_name: &str,
        codec: &BluetoothCodec,
    ) -> Result<(), AudioEngineError> {
        Self::set_card_profile(card_name, codec.to_profile_name())
    }

    /// Enables Pro Audio mode (the pro-audio profile) on the given sound card.
    pub fn enable_pro_audio(card_name: &str) -> Result<(), AudioEngineError> {
        Self::set_card_profile(card_name, "pro-audio")
    }

    /// Disables Pro Audio and safely restores the standard stereo profile.
    pub fn disable_pro_audio(card_name: &str) -> Result<String, AudioEngineError> {
        imp::disable_pro_audio(card_name)
    }

    /// Parses the output of `pactl list sinks`.
    pub fn parse_sinks(text: &str) -> Vec<AudioSink> {
        text.split("Sink #").filter_map(parse_sink).collect()
    }

    /// Selects the indices of Windows `Audio/Sink` candidates to expose:
    /// prefers `wasapi2` over legacy `wasapi` (otherwise keeps all), deduplicates by ID,
    /// and hides the virtual default placeholder whenever real hardware endpoints exist.
    pub fn select_windows_sink_indices(candidates: &[WindowsDeviceCandidate]) -> Vec<usize> {
        let has_api = |target: &str| {
            candidates.iter().any(|c| {
                c.api
                    .as_deref()
                    .is_some_and(|a| a.eq_ignore_ascii_case(target))
            })
        };
        let preferred_api = if has_api("wasapi2") {
            Some("wasapi2")
        } else if has_api("wasapi") {
            Some("wasapi")
        } else {
            None
        };

        let mut seen = HashSet::new();
        let mut filtered = Vec::new();
        for (idx, candidate) in candidates.iter().enumerate() {
            if let Some(target) = preferred_api {
                let matches = candidate
                    .api
                    .as_deref()
                    .is_some_and(|a| a.eq_ignore_ascii_case(target));
                if !matches {
                    continue;
                }
            }
            if seen.insert(candidate.id.as_str()) {
                filtered.push(idx);
            }
        }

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
        let mut cards = Vec::new();
        let card_blocks = text.split("Card #");

        for block in card_blocks {
            let block = block.trim();
            if block.is_empty() {
                continue;
            }

            let lines: Vec<&str> = block.lines().collect();
            let first_line = lines[0].trim();
            let index: u32 = first_line.parse().unwrap_or(0);

            let mut name = String::new();
            let mut description = String::new();
            let mut active_profile = None;
            let mut profiles = Vec::new();

            let mut in_profiles_section = false;

            for line in lines.iter().skip(1) {
                let trimmed = line.trim();

                if let Some(stripped) = trimmed.strip_prefix("Name: ") {
                    name = stripped.to_string();
                } else if let Some(stripped) = trimmed.strip_prefix("device.description = \"") {
                    if let Some(end) = stripped.find('\"') {
                        description = stripped[..end].to_string();
                    }
                } else if let Some(stripped) = trimmed.strip_prefix("Active Profile: ") {
                    active_profile = Some(stripped.to_string());
                } else if trimmed == "Profiles:" {
                    in_profiles_section = true;
                } else if trimmed.starts_with("Ports:") {
                    in_profiles_section = false;
                } else if in_profiles_section {
                    if trimmed.is_empty() || trimmed.starts_with("Part of profile") {
                        continue;
                    }
                    // `<name>: <description> (sinks: …)`. Names contain colons
                    // (`output:analog-stereo`), so split at the first colon *and space*.
                    if let Some((prof_name, rest)) = trimmed.split_once(": ") {
                        let prof_name = prof_name.to_string();
                        let (description, meta) =
                            rest.rsplit_once(" (sinks:").unwrap_or((rest, ""));

                        let is_pro_audio = prof_name == "pro-audio";
                        let bluetooth_codec = BluetoothCodec::from_profile_name(&prof_name);
                        let available = !meta.contains("available: no");

                        profiles.push(AudioCardProfile {
                            name: prof_name,
                            description: description.to_string(),
                            available,
                            is_pro_audio,
                            bluetooth_codec,
                        });
                    }
                }
            }

            if !name.is_empty() {
                let is_bluetooth = name.starts_with("bluez_card");
                if description.is_empty() {
                    description = name.clone();
                }

                cards.push(AudioCard {
                    index,
                    name,
                    description,
                    is_bluetooth,
                    active_profile,
                    profiles,
                });
            }
        }

        cards
    }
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
    let label = properties
        .get("node.nick")
        .map(|nick| nick.to_string())
        .or(description)
        .unwrap_or_else(|| name.clone());
    let kind = sink_kind(&name, active_port, &properties);

    // `s32le 2ch 48000Hz`
    let mut spec = sample_spec.split_whitespace();
    let sample_format = spec.next().map(str::to_string);
    let sample_rate_hz = spec.find_map(|part| part.strip_suffix("Hz")?.parse().ok());

    Some(AudioSink {
        label,
        detail: properties
            .get("device.profile.description")
            .map(|d| d.to_string()),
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
