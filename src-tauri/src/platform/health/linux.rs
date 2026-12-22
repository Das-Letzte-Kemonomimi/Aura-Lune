//! Linux audio backend health probe (`pw-cli info 0`).

use super::AudioBackendProbe;

pub(super) async fn probe_audio_backend() -> AudioBackendProbe {
    let pw_status = crate::platform::env::host_tokio_command("pw-cli")
        .arg("info")
        .arg("0")
        .kill_on_drop(true)
        .output()
        .await;
    let (pipewire_active, pipewire_version) = if let Ok(out) = pw_status {
        if out.status.success() {
            let txt = String::from_utf8_lossy(&out.stdout);
            let version = txt.lines().find(|l| l.contains("core.version")).map(|l| {
                l.split('=')
                    .nth(1)
                    .unwrap_or("")
                    .trim()
                    .trim_matches('"')
                    .to_string()
            });
            (true, version)
        } else {
            (false, None)
        }
    } else {
        (false, None)
    };
    let backend_name = if pipewire_active {
        "PipeWire"
    } else {
        "PulseAudio / ALSA"
    };
    AudioBackendProbe {
        active: pipewire_active,
        backend_name: backend_name.to_string(),
        version: pipewire_version.clone(),
        pipewire_active,
        pipewire_version,
    }
}
