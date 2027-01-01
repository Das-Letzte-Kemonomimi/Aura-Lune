//! Desktop bar status export and shell control IPC façade.
//!
//! Linux uses `$XDG_RUNTIME_DIR/auralune/` (Waybar JSON, FIFO `ctl`, Unix domain socket);
//! non-Linux targets keep the pure command parser and status schema while exposing clean no-ops.

use crate::bridge::PlaybackHostBridge;
use audio_engine::AudioEngine;
use audio_engine::private_dir::fallback_base_dir;
use domain::PlaybackState;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub use linux::{
    ControlIpcServer, cleanup_waybar_status, write_waybar_status, write_waybar_status_to_path,
};

#[cfg(not(target_os = "linux"))]
mod stub;
#[cfg(not(target_os = "linux"))]
pub use stub::{ControlIpcServer, cleanup_waybar_status, write_waybar_status};

/// File name of the Waybar status in the runtime directory.
pub const WAYBAR_STATUS_FILE: &str = "auralune.json";
/// Name of the control FIFO in the runtime directory.
const CONTROL_FIFO_FILE: &str = "ctl";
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
            tooltip: "Auralune Hi-Fi Music Player\nNothing playing".to_string(),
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
    prev.is_none_or(|prev| {
        let same_position = WaybarStatus {
            position_ms: prev.position_ms,
            ..next.clone()
        };
        *prev != same_position
    })
}

/// Full path of the Waybar status file.
pub fn waybar_status_path() -> PathBuf {
    fallback_base_dir().join(WAYBAR_STATUS_FILE)
}

/// Full path of the control FIFO.
pub fn control_fifo_path() -> PathBuf {
    fallback_base_dir().join(CONTROL_FIFO_FILE)
}

/// Volume when `mute` was used without a known level before it: heard, but never a shock.
const UNMUTE_FALLBACK_VOLUME: f64 = 0.5;

/// The volume `mute` took away, as `f64` bits; zero when there is none to give back.
static VOLUME_BEFORE_MUTE: AtomicU64 = AtomicU64::new(0);

/// Runs a text command from the FIFO or the socket through `bridge` and returns the answer.
pub fn execute_command(
    engine: &AudioEngine,
    bridge: &dyn PlaybackHostBridge,
    cmd: &str,
) -> &'static str {
    let lower = cmd.to_lowercase();
    let mut words = lower.split_whitespace();
    match words.next().unwrap_or_default() {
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
            let _ = bridge.set_volume((engine.volume() + 0.05).min(1.0));
            "OK: VOLUME_UP"
        }
        "vol_down" | "vol-down" | "volume_down" | "volume-down" => {
            let _ = bridge.set_volume((engine.volume() - 0.05).max(0.0));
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
        "seek" => match words.next().map(str::parse::<i64>) {
            Some(Ok(seconds)) => {
                let _ = bridge.seek_by(seconds.saturating_mul(1000));
                "OK: SEEK"
            }
            Some(Err(_)) => "ERR: INVALID_SEEK_ARG",
            None => "ERR: MISSING_SEEK_ARG",
        },
        "ping" => "PONG: AURALUNE_IPC_OK",
        _ => {
            "ERR: UNKNOWN_COMMAND (available: play, pause, toggle, next, prev, stop, vol_up, vol_down, mute, seek <+-secs>, ping)"
        }
    }
}
