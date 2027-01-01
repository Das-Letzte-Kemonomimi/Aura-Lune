//! Sends the current track to Discord.

use super::{DiscordRpcWorker, unix_now};
use crate::discord_rpc::build_activity_payload;
use crate::discord_rpc::transport::send_ipc_frame;
use domain::PlaybackState;
use serde_json::{Value, json};
use tracing::{debug, info};

impl DiscordRpcWorker {
    pub(super) async fn refresh_activity(&mut self) {
        if !self.enabled {
            return;
        }
        let track = match &self.current_track {
            Some(track) if self.playback_state != PlaybackState::Stopped => track.clone(),
            _ => return self.clear_activity().await,
        };
        if !self.try_connect().await {
            return;
        }

        let now_unix = unix_now();
        let position_ms = self.live_position_ms();
        let activity = build_activity_payload(
            &track,
            self.playback_state,
            position_ms,
            self.duration_ms,
            now_unix,
        );
        self.shown_start_unix = (self.playback_state == PlaybackState::Playing)
            .then(|| now_unix.saturating_sub(position_ms / 1000));
        self.send_activity(activity).await;
    }

    /// Shows nothing on Discord and drops what was about to be sent.
    pub(super) async fn clear_activity(&mut self) {
        self.flush_at = None;
        self.cover_hold = None;
        self.shown_start_unix = None;
        self.send_activity(Value::Null).await;
    }

    async fn send_activity(&mut self, activity: Value) {
        if let Some(connection) = &mut self.connection {
            self.nonce_counter += 1;
            let payload = json!({
                "cmd": "SET_ACTIVITY",
                "args": { "pid": std::process::id(), "activity": activity },
                "nonce": self.nonce_counter.to_string()
            })
            .to_string();
            if let Err(e) = send_ipc_frame(&mut connection.writer, 1, &payload).await {
                debug!("Failed to send SET_ACTIVITY to Discord: {e}");
                return self.connection_lost();
            }
            info!("Sent the activity to Discord RPC: {}", activity["details"]);
        }
        self.update_shared_status();
    }
}
