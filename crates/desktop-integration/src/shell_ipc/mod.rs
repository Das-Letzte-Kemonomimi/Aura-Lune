//! Desktop bar status export and shell control IPC façade.
//!
//! Linux uses `$XDG_RUNTIME_DIR/auralune/` (Waybar JSON, FIFO `ctl`, Unix domain socket);
//! non-Linux targets keep the pure command parser and status schema while exposing clean no-ops.

use crate::bridge::{EngineHostBridge, PlaybackHostBridge};
use audio_engine::AudioEngine;
use domain::PlaybackState;
use serde::{Deserialize, Serialize};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(not(target_os = "linux"))]
mod stub;
#[cfg(not(target_os = "linux"))]
use stub as imp;

pub use audio_engine::private_dir::{current_uid, ensure_private_dir};

/// File name of the Waybar status in the runtime directory.
pub const WAYBAR_STATUS_FILE: &str = "auralune.json";
/// Name of the control FIFO in the runtime directory.
pub const CONTROL_FIFO_FILE: &str = "ctl";
/// Name of the control Unix socket in the runtime directory.
pub const CONTROL_SOCKET_FILE: &str = "auralune.sock";

/// Status structure compatible with the Waybar custom module (`return-type: "json"`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WaybarStatus {
    /// Main text shown on the bar (e.g. "Artist - Title")
    pub text: String,
    /// Alternative class (e.g. "playing", "paused", "stopped")
    pub alt: String,
    /// Multi-line tooltip with details on hover
    pub tooltip: String,
    /// CSS class for styling in Waybar's style.css
    pub class: String,
    /// Playback progress in percent (0 - 100)
    pub percentage: u8,
    /// Volume level in percent (0 - 100)
    pub volume: u8,
    /// Optional path to the album cover
    pub art_url: Option<String>,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub state: String,
    pub position_ms: u64,
    pub duration_ms: u64,
}

impl Default for WaybarStatus {
    fn default() -> Self {
        Self {
            text: "Auralune: Ready".to_string(),
            alt: "stopped".to_string(),
            tooltip: "Auralune Hi-Fi Music Player
Nothing playing"
                .to_string(),
            class: "stopped".to_string(),
            percentage: 0,
            volume: 100,
            art_url: None,
            title: "No track".to_string(),
            artist: "Auralune".to_string(),
            album: String::new(),
            state: "Stopped".to_string(),
            position_ms: 0,
            duration_ms: 0,
        }
    }
}

/// Whether two Waybar snapshots differ meaningfully (ignoring raw `position_ms` jitter so a
/// paused or stopped player emits zero file writes while preserving progress-percentage updates).
pub fn waybar_status_changed(prev: Option<&WaybarStatus>, next: &WaybarStatus) -> bool {
    let Some(prev) = prev else {
        return true;
    };
    prev.text != next.text
        || prev.alt != next.alt
        || prev.tooltip != next.tooltip
        || prev.class != next.class
        || prev.percentage != next.percentage
        || prev.volume != next.volume
        || prev.art_url != next.art_url
        || prev.title != next.title
        || prev.artist != next.artist
        || prev.album != next.album
        || prev.state != next.state
        || prev.duration_ms != next.duration_ms
}

/// Path of the runtime directory (without creating it).
pub fn runtime_dir_path() -> PathBuf {
    imp::runtime_dir_path()
}

/// Creates (if needed) and verifies the private runtime directory.
pub fn ensure_runtime_dir() -> io::Result<PathBuf> {
    imp::ensure_runtime_dir()
}

/// Full path of the Waybar status file.
pub fn waybar_status_path() -> PathBuf {
    runtime_dir_path().join(WAYBAR_STATUS_FILE)
}

/// Full path of the control FIFO.
pub fn control_fifo_path() -> PathBuf {
    runtime_dir_path().join(CONTROL_FIFO_FILE)
}

/// Full path of the control Unix socket.
pub fn control_socket_path() -> PathBuf {
    runtime_dir_path().join(CONTROL_SOCKET_FILE)
}

/// Writes the status atomically when it changed (no-op on non-Linux).
pub fn write_waybar_status(status: &WaybarStatus) -> io::Result<()> {
    imp::write_waybar_status(status)
}

/// Writes the status JSON to `target_path`.
pub fn write_waybar_status_to_path(
    status: &WaybarStatus,
    target_path: impl AsRef<Path>,
) -> io::Result<()> {
    imp::write_waybar_status_to_path(status, target_path.as_ref())
}

/// Clears the status file when the app closes (no-op on non-Linux).
pub fn cleanup_waybar_status() {
    imp::cleanup_waybar_status();
}

/// Volume when `mute` was used without a known level before it: heard, but never a shock.
const UNMUTE_FALLBACK_VOLUME: f64 = 0.5;

/// The volume `mute` took away, as `f64` bits; zero when there is none to give back.
static VOLUME_BEFORE_MUTE: AtomicU64 = AtomicU64::new(0);

/// Runs a text command routed through `bridge`.
pub fn execute_command_with_bridge(
    engine: &Arc<AudioEngine>,
    bridge: &dyn PlaybackHostBridge,
    cmd: &str,
) -> &'static str {
    let lower = cmd.to_lowercase();
    let parts: Vec<&str> = lower.split_whitespace().collect();
    let action = parts.first().copied().unwrap_or("");

    match action {
        "play" => {
            let _ = bridge.play();
            "OK: PLAY"
        }
        "pause" => {
            let _ = bridge.pause();
            "OK: PAUSE"
        }
        "play_pause" | "play-pause" | "toggle" => match bridge.play_pause() {
            Ok(PlaybackState::Paused) => "OK: TOGGLE -> PAUSED",
            _ => "OK: TOGGLE -> PLAYING",
        },
        "stop" => {
            let _ = bridge.stop();
            "OK: STOP"
        }
        "next" => {
            let _ = bridge.next();
            "OK: NEXT"
        }
        "prev" | "previous" => {
            let _ = bridge.previous();
            "OK: PREVIOUS"
        }
        "vol_up" | "vol-up" | "volume_up" | "volume-up" => {
            let curr = engine.volume();
            let next = (curr + 0.05).min(1.0);
            let _ = bridge.set_volume(next);
            "OK: VOLUME_UP"
        }
        "vol_down" | "vol-down" | "volume_down" | "volume-down" => {
            let curr = engine.volume();
            let next = (curr - 0.05).max(0.0);
            let _ = bridge.set_volume(next);
            "OK: VOLUME_DOWN"
        }
        "mute" | "toggle_mute" => {
            let curr = engine.volume();
            if curr > 0.001 {
                VOLUME_BEFORE_MUTE.store(curr.to_bits(), Ordering::Relaxed);
                let _ = bridge.set_volume(0.0);
                "OK: MUTED"
            } else {
                let before = f64::from_bits(VOLUME_BEFORE_MUTE.swap(0, Ordering::Relaxed));
                let restored = if before > 0.001 {
                    before
                } else {
                    UNMUTE_FALLBACK_VOLUME
                };
                let _ = bridge.set_volume(restored);
                "OK: UNMUTED"
            }
        }
        "seek" => {
            if let Some(arg) = parts.get(1) {
                if let Ok(offset_secs) = arg.parse::<i64>() {
                    let _ = bridge.seek_by(offset_secs.saturating_mul(1000));
                    "OK: SEEK"
                } else {
                    "ERR: INVALID_SEEK_ARG"
                }
            } else {
                "ERR: MISSING_SEEK_ARG"
            }
        }
        "ping" => "PONG: AURALUNE_IPC_OK",
        _ => {
            "ERR: UNKNOWN_COMMAND (available: play, pause, toggle, next, prev, stop, vol_up, vol_down, mute, seek <+-secs>, ping)"
        }
    }
}

/// Runs a text command directly against `engine` (standalone helper kept for tests).
pub fn execute_command(engine: &Arc<AudioEngine>, cmd: &str) -> &'static str {
    let bridge = EngineHostBridge::new(engine.clone());
    execute_command_with_bridge(engine, &bridge, cmd)
}

/// IPC controller for shell/bar integration.
pub struct ControlIpcServer(imp::ControlIpcServerImpl);

impl ControlIpcServer {
    /// Creates a new IPC server instance delegating directly to `engine`.
    pub fn new(engine: Arc<AudioEngine>) -> Self {
        let bridge: Arc<dyn PlaybackHostBridge> = Arc::new(EngineHostBridge::new(engine.clone()));
        Self::with_bridge(engine, bridge)
    }

    /// Creates a new IPC server instance routing commands through the host coordinator `bridge`.
    pub fn with_bridge(engine: Arc<AudioEngine>, bridge: Arc<dyn PlaybackHostBridge>) -> Self {
        Self(imp::ControlIpcServerImpl::with_bridge(engine, bridge))
    }

    /// Starts listening on platform IPC channels (no-op on non-Linux).
    pub fn start(&self, rt: &tokio::runtime::Runtime) {
        self.0.start(rt);
    }

    /// Shuts the server down and cleans up IPC files.
    pub fn stop(&self) {
        self.0.stop();
    }

    /// Runs a text command directly against `engine` (standalone helper kept for tests).
    pub fn execute_command(engine: &Arc<AudioEngine>, cmd: &str) -> &'static str {
        execute_command(engine, cmd)
    }

    /// Runs a text command routed through `bridge`.
    pub fn execute_command_with_bridge(
        engine: &Arc<AudioEngine>,
        bridge: &dyn PlaybackHostBridge,
        cmd: &str,
    ) -> &'static str {
        execute_command_with_bridge(engine, bridge, cmd)
    }
}

/// Compatibility submodule mirroring the former top-level `desktop_integration::runtime_dir`.
pub mod runtime_dir {
    pub use super::{
        CONTROL_FIFO_FILE, CONTROL_SOCKET_FILE, WAYBAR_STATUS_FILE, control_fifo_path,
        control_socket_path, current_uid, ensure_private_dir, ensure_runtime_dir, runtime_dir_path,
        waybar_status_path,
    };
}
