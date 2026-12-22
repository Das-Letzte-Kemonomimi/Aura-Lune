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

impl Default for PlatformCapabilities {
    fn default() -> Self {
        current_capabilities()
    }
}

/// Returns the capabilities for the compiled target platform.
pub fn current_capabilities() -> PlatformCapabilities {
    #[cfg(target_os = "windows")]
    {
        PlatformCapabilities {
            platform: "windows".to_string(),
            audio_backend_label: "WASAPI".to_string(),
            media_controls_label: "Windows SMTC".to_string(),
            supports_card_profiles: false,
            supports_bluetooth_codecs: false,
            supports_waybar_ipc: false,
            supports_fifo_ipc: false,
            media_origin: crate::media_protocol::media_origin().to_string(),
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let platform = if cfg!(target_os = "macos") {
            "macos"
        } else {
            "linux"
        };
        PlatformCapabilities {
            platform: platform.to_string(),
            audio_backend_label: "PipeWire".to_string(),
            media_controls_label: "MPRIS v2 D-Bus".to_string(),
            supports_card_profiles: cfg!(target_os = "linux"),
            supports_bluetooth_codecs: cfg!(target_os = "linux"),
            supports_waybar_ipc: cfg!(target_os = "linux"),
            supports_fifo_ipc: cfg!(target_os = "linux"),
            media_origin: crate::media_protocol::media_origin().to_string(),
        }
    }
}
