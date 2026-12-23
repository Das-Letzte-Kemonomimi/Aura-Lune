//! Audio backend probe façade (PipeWire or PulseAudio on Linux, WASAPI on Windows).

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

/// The sound system the player's output talks to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AudioBackendProbe {
    pub name: String,
    pub version: Option<String>,
}

/// Asks the OS which audio backend is running.
pub async fn probe_audio_backend() -> AudioBackendProbe {
    imp::probe_audio_backend().await
}

/// The `core.version` property in the output of `pw-cli info 0`.
pub fn parse_pipewire_version(text: &str) -> Option<String> {
    let line = text.lines().find(|line| line.contains("core.version"))?;
    let version = line.split_once('=')?.1.trim().trim_matches('"');
    (!version.is_empty()).then(|| version.to_string())
}

/// The server named by `pactl info`: `PulseAudio (on PipeWire 1.4.2)` is PipeWire.
pub fn parse_pactl_server(text: &str) -> Option<AudioBackendProbe> {
    let field = |label: &str| {
        text.lines()
            .find_map(|line| line.trim().strip_prefix(label))
    };
    let server = field("Server Name:")?.trim();
    if let Some((_, version)) = server.split_once("on PipeWire ") {
        return Some(AudioBackendProbe {
            name: "PipeWire".to_string(),
            version: Some(version.trim_end_matches(')').to_string()),
        });
    }
    Some(AudioBackendProbe {
        name: "PulseAudio".to_string(),
        version: field("Server Version:").map(|version| version.trim().to_string()),
    })
}
