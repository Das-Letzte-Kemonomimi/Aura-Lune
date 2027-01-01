//! Desktop integration: cross-platform OS media controls (MPRIS on Linux, SMTC on Windows),
//! Discord Rich Presence (RPC), and Linux shell/Waybar IPC channels.

#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

mod bridge;
mod discord_rpc;
mod media_controls;
mod shell_ipc;

pub use bridge::{EngineHostBridge, HostBridgeError, PlaybackHostBridge};
pub use discord_rpc::{
    DEFAULT_DISCORD_CLIENT_ID, DiscordRpcController, DiscordRpcStatus, DiscordTrackInfo,
    build_activity_payload, next_reconnect_backoff,
};
pub use media_controls::{
    LateMediaControls, MediaControls, MediaTrackInfo, start_media_controls_in_background,
};
#[cfg(target_os = "linux")]
pub use shell_ipc::write_waybar_status_to_path;
pub use shell_ipc::{
    ControlIpcServer, WAYBAR_STATUS_FILE, WaybarStatus, cleanup_waybar_status, control_fifo_path,
    execute_command, waybar_status_changed, waybar_status_path, write_waybar_status,
};
