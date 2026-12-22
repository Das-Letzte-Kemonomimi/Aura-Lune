//! Sound card management, Pro Audio mode and Bluetooth codecs (PipeWire / WirePlumber via `pactl`).

use super::DeviceManager;
use crate::error::AudioEngineError;
use domain::device::{AudioCard, AudioSink};
use std::process::Command;
use tracing::info;

pub(super) fn list_cards() -> Result<Vec<AudioCard>, AudioEngineError> {
    Ok(DeviceManager::parse_cards(&pactl_text(&["list", "cards"])?))
}

pub(super) fn list_sinks() -> Result<Vec<AudioSink>, AudioEngineError> {
    Ok(DeviceManager::parse_sinks(&pactl_text(&["list", "sinks"])?))
}

pub(super) fn default_sink() -> Option<String> {
    let text = pactl_text(&["get-default-sink"]).ok()?;
    Some(text.trim().to_string()).filter(|name| !name.is_empty())
}

pub(super) fn sink_exists(name: &str) -> bool {
    list_sinks().is_ok_and(|sinks| sinks.iter().any(|s| s.name == name))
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

pub(super) fn set_card_profile(
    card_name: &str,
    profile_name: &str,
) -> Result<(), AudioEngineError> {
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

pub(super) fn disable_pro_audio(card_name: &str) -> Result<String, AudioEngineError> {
    let cards = list_cards()?;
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
    set_card_profile(card_name, &fallback_profile)?;
    Ok(fallback_profile)
}
