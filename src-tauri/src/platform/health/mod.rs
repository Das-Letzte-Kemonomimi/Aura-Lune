//! Audio backend health probe façade (PipeWire on Linux, WASAPI on Windows).

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

/// Normalized result of probing the OS audio backend.
#[derive(Debug, Clone)]
pub struct AudioBackendProbe {
    pub active: bool,
    pub backend_name: String,
    pub version: Option<String>,
    pub pipewire_active: bool,
    pub pipewire_version: Option<String>,
}

/// Probes the OS audio backend (PipeWire via `pw-cli` on Linux, WASAPI2/WASAPI plugins on Windows).
pub async fn probe_audio_backend() -> AudioBackendProbe {
    imp::probe_audio_backend().await
}
