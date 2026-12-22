//! Windows audio backend health probe (GStreamer `wasapi2sink` / `wasapisink`).

use super::AudioBackendProbe;
use gstreamer as gst;

pub(super) async fn probe_audio_backend() -> AudioBackendProbe {
    let has_wasapi2 = gst::ElementFactory::find("wasapi2sink").is_some();
    let has_wasapi = gst::ElementFactory::find("wasapisink").is_some();
    let (active, backend_name) = if has_wasapi2 {
        (true, "WASAPI2")
    } else if has_wasapi {
        (true, "WASAPI")
    } else {
        (false, "DirectSound / Auto")
    };
    AudioBackendProbe {
        active,
        backend_name: backend_name.to_string(),
        version: None,
        pipewire_active: false,
        pipewire_version: None,
    }
}
