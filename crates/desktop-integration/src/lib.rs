//! Desktop integration: cross-platform OS media controls (MPRIS on Linux, SMTC on Windows),
//! Discord Rich Presence (RPC), and Linux shell/Waybar IPC channels.

pub mod bridge;
pub mod discord_rpc;
pub mod media_controls;
pub mod shell_ipc;

pub use bridge::{EngineHostBridge, HostBridgeError, PlaybackHostBridge};
pub use discord_rpc::{
    DEFAULT_DISCORD_CLIENT_ID, DiscordRpcController, DiscordRpcStatus, DiscordTrackInfo,
    build_activity_payload, next_reconnect_backoff,
};
#[cfg(target_os = "windows")]
pub use media_controls::SmtcMediaControls;
pub use media_controls::{
    LateMediaControls, MediaControls, MediaTrackInfo, MprisTrackInfo, NoopMediaControls,
    start_media_controls, start_media_controls_in_background, start_media_controls_with_window,
};
#[cfg(target_os = "linux")]
pub use media_controls::{MprisController, MprisMediaControls};
pub use shell_ipc::{
    ControlIpcServer, WaybarStatus, cleanup_waybar_status, control_fifo_path, control_socket_path,
    execute_command, execute_command_with_bridge, runtime_dir, waybar_status_changed,
    waybar_status_path, write_waybar_status, write_waybar_status_to_path,
};
