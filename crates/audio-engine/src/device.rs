//! Sound card management, Pro Audio mode and Bluetooth codecs (PipeWire / WirePlumber).

use crate::error::AudioEngineError;
use domain::device::{AudioCard, AudioCardProfile, AudioSink, AudioSinkKind, BluetoothCodec};
use std::collections::HashMap;
use std::process::Command;
use tracing::info;

/// Manager for audio devices and PipeWire profiles.
pub struct DeviceManager;

impl DeviceManager {
    /// Lists every detected sound card and its profiles.
    pub fn list_cards() -> Result<Vec<AudioCard>, AudioEngineError> {
        Ok(Self::parse_cards(&Self::pactl_text(&["list", "cards"])?))
    }

    /// Lists the output devices playback can be sent to.
    pub fn list_sinks() -> Result<Vec<AudioSink>, AudioEngineError> {
        Ok(Self::parse_sinks(&Self::pactl_text(&["list", "sinks"])?))
    }

    /// Name of the system's default output device, if the sound server reports one.
    pub fn default_sink() -> Option<String> {
        let text = Self::pactl_text(&["get-default-sink"]).ok()?;
        Some(text.trim().to_string()).filter(|name| !name.is_empty())
    }

    /// Whether an output device with this name is connected right now.
    pub fn sink_exists(name: &str) -> bool {
        Self::list_sinks().is_ok_and(|sinks| sinks.iter().any(|s| s.name == name))
    }

    fn pactl_text(args: &[&str]) -> Result<String, AudioEngineError> {
        // The parsers expect English labels ("Card #", "Name:", "Profiles:"), so
        // force untranslated output regardless of the system language.
        let output = Command::new("pactl")
            .env("LC_ALL", "C")
            .args(args)
            .output()
            .map_err(AudioEngineError::Io)?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(AudioEngineError::External(format!(
                "pactl {} failed: {stderr}",
                args.join(" ")
            )));
        }

        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }

    /// Parses the output of `pactl list sinks`.
    pub fn parse_sinks(text: &str) -> Vec<AudioSink> {
        text.split("Sink #").filter_map(parse_sink).collect()
    }

    /// Switches a sound card's profile (e.g. to pro-audio or a Bluetooth codec).
    pub fn set_card_profile(card_name: &str, profile_name: &str) -> Result<(), AudioEngineError> {
        info!(
            "Switching card '{}' to profile '{}'",
            card_name, profile_name
        );

        // `--`: names from the UI are never interpreted as pactl options (`--server=…`).
        let status = Command::new("pactl")
            .arg("set-card-profile")
            .arg("--")
            .arg(card_name)
            .arg(profile_name)
            .status()
            .map_err(AudioEngineError::Io)?;

        if !status.success() {
            return Err(AudioEngineError::External(format!(
                "Failed to activate profile '{profile_name}' on card '{card_name}'"
            )));
        }

        Ok(())
    }

    /// Switches the Bluetooth codec profile on the given Bluetooth card.
    pub fn set_bluetooth_codec(
        card_name: &str,
        codec: &BluetoothCodec,
    ) -> Result<(), AudioEngineError> {
        let profile = codec.to_profile_name();
        Self::set_card_profile(card_name, profile)
    }

    /// Enables Pro Audio mode (the pro-audio profile) on the given sound card.
    pub fn enable_pro_audio(card_name: &str) -> Result<(), AudioEngineError> {
        Self::set_card_profile(card_name, "pro-audio")
    }

    /// Disables Pro Audio and safely restores the standard stereo profile (e.g. output:analog-stereo).
    pub fn disable_pro_audio(card_name: &str) -> Result<String, AudioEngineError> {
        let cards = Self::list_cards()?;
        let card = cards
            .iter()
            .find(|c| c.name == card_name)
            .ok_or_else(|| AudioEngineError::NotFound(format!("card {card_name}")))?;

        let fallback_profile = card
            .standard_output_profile()
            .map(|p| p.name.clone())
            .unwrap_or_else(|| "output:analog-stereo+input:analog-stereo".to_string());

        info!(
            "Disabling Pro Audio on card '{}', restoring profile '{}'",
            card_name, fallback_profile
        );
        Self::set_card_profile(card_name, &fallback_profile)?;
        Ok(fallback_profile)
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
