//! Sends the current track to Discord.

use super::*;

/// How long until Discord's progress bar has passed the end of a track that started at
/// `start_unix`; the bar has to be reset if the track is still playing by then.
pub(super) fn time_until_overrun(
    start_unix: u64,
    duration_ms: u64,
    now_unix: u64,
) -> Option<Duration> {
    let duration_secs = duration_ms / 1000;
    (duration_secs > 0)
        .then(|| Duration::from_secs((start_unix + duration_secs + 2).saturating_sub(now_unix)))
}

impl DiscordRpcWorker {
    pub(super) async fn refresh_activity(&mut self) {
        if !self.enabled {
            return;
        }

        let track = match &self.current_track {
            Some(t) => t.clone(),
            None => {
                self.clear_discord_activity().await;
                return;
            }
        };

        if self.playback_state == PlaybackState::Stopped {
            self.clear_discord_activity().await;
            return;
        }

        if !self.try_connect().await {
            return;
        }

        let nonce = self.next_nonce();
        let pid = std::process::id();

        let now_unix = unix_now();

        let position_ms = self.live_position_ms();
        let elapsed_secs = position_ms / 1000;
        let start_time = now_unix.saturating_sub(elapsed_secs);
        self.last_start_unix = Some(start_time);

        let activity = build_activity_payload(
            &track,
            self.playback_state,
            position_ms,
            self.current_duration_ms,
            now_unix,
        );

        let payload = serde_json::json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": pid,
                "activity": activity
            },
            "nonce": nonce
        })
        .to_string();

        if let Some(writer) = self.writer.as_mut() {
            if let Err(e) = send_ipc_frame(writer, 1, &payload).await {
                debug!("Failed to send SET_ACTIVITY to Discord: {}", e);
                self.connection_lost();
            } else {
                info!("Sent the activity to Discord RPC: {}", track.title);
                self.update_shared_status();
            }
        }
    }

    pub(super) async fn clear_discord_activity(&mut self) {
        if self.writer.is_none() {
            self.update_shared_status();
            return;
        }

        let nonce = self.next_nonce();
        let pid = std::process::id();
        let payload = serde_json::json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": pid,
                "activity": serde_json::Value::Null
            },
            "nonce": nonce
        })
        .to_string();

        if let Some(writer) = self.writer.as_mut() {
            if let Err(e) = send_ipc_frame(writer, 1, &payload).await {
                debug!("Failed to clear the Discord activity: {}", e);
                self.connection_lost();
            } else {
                debug!("Cleared the Discord RPC activity");
                self.update_shared_status();
            }
        }
    }
}
