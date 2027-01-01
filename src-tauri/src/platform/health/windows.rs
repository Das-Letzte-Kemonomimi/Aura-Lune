//! Windows audio backend probe (GStreamer `wasapi2sink` / `wasapisink`).

use super::AudioBackendProbe;
use gstreamer as gst;

/// Asks the system which audio backend is running.
pub async fn probe_audio_backend() -> AudioBackendProbe {
    let installed = |name: &str| gst::ElementFactory::find(name).is_some();
    let name = if installed("wasapi2sink") {
        "WASAPI2"
    } else if installed("wasapisink") {
        "WASAPI"
    } else {
        "DirectSound / Auto"
    };
    AudioBackendProbe {
        name: name.to_string(),
        version: None,
    }
}
