//! Sound card management, Pro Audio mode and Bluetooth codecs (PipeWire / WirePlumber via `pactl`).

use super::DeviceManager;
use crate::error::AudioEngineError;
use domain::device::{AudioCard, AudioCardProfile, AudioSink};
use std::process::Command;
use tracing::info;

impl DeviceManager {
    /// Lists every detected sound card and its profiles.
    pub fn list_cards() -> Result<Vec<AudioCard>, AudioEngineError> {
        Ok(Self::parse_cards(&pactl(&["list", "cards"])?))
    }

    /// Lists the output devices playback can be sent to.
    pub fn list_sinks() -> Result<Vec<AudioSink>, AudioEngineError> {
        Ok(Self::parse_sinks(&pactl(&["list", "sinks"])?))
    }

    /// Name of the system's default output device, if the sound server reports one.
    pub fn default_sink() -> Option<String> {
        let text = pactl(&["get-default-sink"]).ok()?;
        Some(text.trim().to_string()).filter(|name| !name.is_empty())
    }

    /// Switches a sound card's profile (e.g. to pro-audio or a Bluetooth codec).
    pub fn set_card_profile(card_name: &str, profile_name: &str) -> Result<(), AudioEngineError> {
        info!("Switching card '{card_name}' to profile '{profile_name}'");
        // `--`: names from the UI are never interpreted as pactl options (`--server=…`).
        pactl(&["set-card-profile", "--", card_name, profile_name])?;
        Ok(())
    }

    /// Disables Pro Audio and safely restores the standard stereo profile.
    pub fn disable_pro_audio(card_name: &str) -> Result<String, AudioEngineError> {
        let cards = Self::list_cards()?;
        let card = cards
            .iter()
            .find(|c| c.name == card_name)
            .ok_or_else(|| AudioEngineError::NotFound(format!("card {card_name}")))?;
        let profile = card.standard_output_profile().map_or(
            "output:analog-stereo+input:analog-stereo",
            |p: &AudioCardProfile| &p.name,
        );
        Self::set_card_profile(card_name, profile)?;
        Ok(profile.to_string())
    }
}

fn pactl(args: &[&str]) -> Result<String, AudioEngineError> {
    // The parsers expect English labels ("Card #", "Name:", "Profiles:"), so
    // force untranslated output regardless of the system language.
    let output = Command::new("pactl")
        .env("LC_ALL", "C")
        .args(args)
        .output()?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AudioEngineError::External(format!(
            "pactl {} failed: {stderr}",
            args.join(" ")
        )));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}
