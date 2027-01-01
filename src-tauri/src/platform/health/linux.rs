//! Linux audio backend probe: `pw-cli`, else what the PulseAudio protocol says about the server.

use super::{AudioBackendProbe, parse_pactl_server, parse_pipewire_version};

async fn output_of(program: &str, args: &[&str]) -> Option<String> {
    let output = crate::platform::env::host_tokio_command(program)
        .env("LC_ALL", "C")
        .args(args)
        .kill_on_drop(true)
        .output()
        .await
        .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Asks the system which audio backend is running.
pub async fn probe_audio_backend() -> AudioBackendProbe {
    if let Some(text) = output_of("pw-cli", &["info", "0"]).await {
        return AudioBackendProbe {
            name: "PipeWire".to_string(),
            version: parse_pipewire_version(&text),
        };
    }
    // `pw-cli` is a separate package, so PipeWire may well be running without it.
    output_of("pactl", &["info"])
        .await
        .and_then(|text| parse_pactl_server(&text))
        .unwrap_or_else(|| AudioBackendProbe {
            name: "PulseAudio / ALSA".to_string(),
            version: None,
        })
}
