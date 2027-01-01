//! OS platform façades keeping `#[cfg(target_os = ...)]` out of application logic.

use serde::{Deserialize, Serialize};

pub mod browser;
pub mod dialogs;
pub mod env;
pub mod fonts;
pub mod health;
pub mod icons;
pub mod notifications;
pub mod paths;
pub mod secrets;
pub mod updater;

/// Target operating system used to parameterize pure cross-OS helpers so Windows and Linux
/// rules can both be unit-tested on Linux CI.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TargetOs {
    Linux,
    Windows,
}

impl TargetOs {
    #[cfg(target_os = "windows")]
    pub const CURRENT: Self = Self::Windows;

    #[cfg(not(target_os = "windows"))]
    pub const CURRENT: Self = Self::Linux;
}

/// Capabilities exposed to the frontend so React views branch on features rather than OS names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlatformCapabilities {
    pub platform: String,
    pub audio_backend_label: String,
    pub media_controls_label: String,
    pub supports_card_profiles: bool,
    pub supports_bluetooth_codecs: bool,
    pub supports_waybar_ipc: bool,
    pub supports_fifo_ipc: bool,
    pub media_origin: String,
}

/// Returns the capabilities for the compiled target platform.
pub fn current_capabilities() -> PlatformCapabilities {
    let (platform, audio_backend, media_controls) = match TargetOs::CURRENT {
        TargetOs::Linux => ("linux", "PipeWire", "MPRIS v2 D-Bus"),
        TargetOs::Windows => ("windows", "WASAPI", "Windows SMTC"),
    };
    let is_linux = TargetOs::CURRENT == TargetOs::Linux;
    PlatformCapabilities {
        platform: platform.to_string(),
        audio_backend_label: audio_backend.to_string(),
        media_controls_label: media_controls.to_string(),
        supports_card_profiles: is_linux,
        supports_bluetooth_codecs: is_linux,
        supports_waybar_ipc: is_linux,
        supports_fifo_ipc: is_linux,
        media_origin: crate::media_protocol::media_origin().to_string(),
    }
}
