//! Background Discord RPC worker loop and connection state management.

use super::activity::build_activity_payload;
use super::socket::{find_discord_socket_candidates, read_ipc_frame, send_ipc_frame};
use super::{
    next_reconnect_backoff, DiscordRpcCommand, DiscordRpcStatus, DiscordTrackInfo,
    DEFAULT_DISCORD_CLIENT_ID,
};
use domain::PlaybackState;
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::net::unix::OwnedWriteHalf;
use tokio::net::UnixStream;
use tokio::sync::mpsc::UnboundedReceiver;
use tracing::{debug, info};

/// Internal worker that handles the Discord Unix IPC socket.
pub(super) struct DiscordRpcWorker {
    enabled: bool,
    client_id: String,
    writer: Option<OwnedWriteHalf>,
    status: Arc<RwLock<DiscordRpcStatus>>,
    current_track: Option<DiscordTrackInfo>,
    playback_state: PlaybackState,
    current_position_ms: u64,
    current_duration_ms: u64,
    reconnect_attempts: u32,
    next_connect_at: Option<tokio::time::Instant>,
    nonce_counter: u64,
    dirty: bool,
    last_sent_at: Option<tokio::time::Instant>,
    last_start_unix: Option<u64>,
}

impl DiscordRpcWorker {
    pub(super) fn new(
        enabled: bool,
        client_id: String,
        status: Arc<RwLock<DiscordRpcStatus>>,
    ) -> Self {
        Self {
            enabled,
            client_id,
            writer: None,
            status,
            current_track: None,
            playback_state: PlaybackState::Stopped,
            current_position_ms: 0,
            current_duration_ms: 0,
            reconnect_attempts: 0,
            next_connect_at: None,
            nonce_counter: 0,
            dirty: false,
            last_sent_at: None,
            last_start_unix: None,
        }
    }

    fn reset_reconnect_backoff(&mut self) {
        self.reconnect_attempts = 0;
        self.next_connect_at = None;
    }

    fn detect_position_jump(&self, position_ms: u64) -> bool {
        let now_unix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let estimated_current_pos_ms = if let Some(st) = self.last_start_unix {
            now_unix.saturating_sub(st) * 1000
        } else {
            self.current_position_ms
        };
        (self.current_position_ms as i64 - position_ms as i64).abs() > 2500
            || (estimated_current_pos_ms as i64 - position_ms as i64).abs() > 2500
    }

    fn schedule_flush(&self, flush_deadline: &mut Option<tokio::time::Instant>) {
        let now = tokio::time::Instant::now();
        // Fast 60ms settle: micro-bursts of commands (UpdateTrack + UpdatePlayback)
        // merge into exactly 1 SET_ACTIVITY frame sent within a fraction of a second
        let settle = now + Duration::from_millis(60);
        // Protection against the Discord Gateway rate limit (max 5 per 20s, min. 1000ms between frames during fast seeking)
        let min_interval = match self.last_sent_at {
            Some(t) => t + Duration::from_millis(1000),
            None => now,
        };
        let target = std::cmp::max(settle, min_interval);
        if let Some(existing) = *flush_deadline {
            if target < existing {
                *flush_deadline = Some(target);
            }
        } else {
            *flush_deadline = Some(target);
        }
    }

    pub(super) async fn run(&mut self, mut rx: UnboundedReceiver<DiscordRpcCommand>) {
        if self.enabled {
            self.try_connect().await;
        }

        let mut flush_deadline: Option<tokio::time::Instant> = None;

        loop {
            let now_instant = tokio::time::Instant::now();
            let reconnect_due = if self.enabled
                && self.writer.is_none()
                && self.current_track.is_some()
                && self.playback_state != PlaybackState::Stopped
            {
                self.next_connect_at
            } else {
                None
            };

            let loop_check_due = if self.enabled
                && self.playback_state == PlaybackState::Playing
                && self.current_duration_ms > 0
            {
                self.last_start_unix
                    .map(|_| now_instant + Duration::from_millis(1500))
            } else {
                None
            };

            let maintenance_deadline = match (reconnect_due, loop_check_due) {
                (Some(a), Some(b)) => Some(std::cmp::min(a, b)),
                (a, b) => a.or(b),
            };

            let flush_fut = async {
                match flush_deadline {
                    Some(dl) => tokio::time::sleep_until(dl).await,
                    None => std::future::pending::<()>().await,
                }
            };

            let maintenance_fut = async {
                match maintenance_deadline {
                    Some(dl) => tokio::time::sleep_until(dl).await,
                    None => std::future::pending::<()>().await,
                }
            };

            tokio::select! {
                cmd = rx.recv() => {
                    let Some(command) = cmd else { break };
                    match command {
                        DiscordRpcCommand::UpdateTrack(mut track) => {
                            if track.art_url.is_none() {
                                if let Some(prev) = &self.current_track {
                                    let same_track = prev.title.trim().eq_ignore_ascii_case(track.title.trim())
                                        && prev.artist.trim().eq_ignore_ascii_case(track.artist.trim())
                                        && prev.album.trim().eq_ignore_ascii_case(track.album.trim());
                                    if same_track {
                                        track.art_url = prev.art_url.clone();
                                    }
                                }
                            }
                            let track_changed = self.current_track.as_ref() != Some(&track);
                            if track.duration_ms > 0 {
                                self.current_duration_ms = track.duration_ms;
                            }
                            self.current_track = Some(track);
                            if self.playback_state == PlaybackState::Stopped {
                                self.playback_state = PlaybackState::Playing;
                            }
                            if track_changed {
                                self.reset_reconnect_backoff();
                                self.dirty = true;
                                self.schedule_flush(&mut flush_deadline);
                            }
                        }
                        DiscordRpcCommand::UpdatePlayback {
                            state,
                            position_ms,
                            duration_ms,
                        } => {
                            let state_changed = self.playback_state != state;
                            self.playback_state = state;
                            let dur_changed = duration_ms > 0 && duration_ms != self.current_duration_ms;
                            if duration_ms > 0 {
                                self.current_duration_ms = duration_ms;
                            }
                            let pos_jump = self.detect_position_jump(position_ms);
                            self.current_position_ms = position_ms;
                            if state_changed || dur_changed || pos_jump {
                                self.dirty = true;
                                self.schedule_flush(&mut flush_deadline);
                            }
                        }
                        DiscordRpcCommand::UpdatePosition(pos) => {
                            let pos_jump = self.detect_position_jump(pos);
                            self.current_position_ms = pos;
                            if pos_jump {
                                self.dirty = true;
                                self.schedule_flush(&mut flush_deadline);
                            }
                        }
                        DiscordRpcCommand::TrackLooped => {
                            self.current_position_ms = 0;
                            self.last_start_unix = None;
                            self.dirty = true;
                            self.schedule_flush(&mut flush_deadline);
                        }
                        DiscordRpcCommand::ClearActivity => {
                            self.playback_state = PlaybackState::Stopped;
                            self.dirty = false;
                            flush_deadline = None;
                            self.clear_discord_activity().await;
                        }
                        DiscordRpcCommand::SetEnabled(enabled) => {
                            self.enabled = enabled;
                            self.update_shared_status();
                            if enabled {
                                self.reset_reconnect_backoff();
                                self.try_connect().await;
                                self.dirty = true;
                                self.schedule_flush(&mut flush_deadline);
                            } else {
                                self.reset_reconnect_backoff();
                                self.dirty = false;
                                flush_deadline = None;
                                self.clear_discord_activity().await;
                                self.disconnect();
                            }
                        }
                        DiscordRpcCommand::SetClientId(new_id) => {
                            let trimmed = new_id.trim();
                            let final_id = if trimmed.is_empty() {
                                DEFAULT_DISCORD_CLIENT_ID.to_string()
                            } else {
                                trimmed.to_string()
                            };
                            if final_id != self.client_id {
                                self.client_id = final_id;
                                self.reset_reconnect_backoff();
                                self.disconnect();
                                if self.enabled {
                                    self.try_connect().await;
                                    self.dirty = true;
                                    self.schedule_flush(&mut flush_deadline);
                                }
                            }
                        }
                    }
                }
                _ = flush_fut => {
                    flush_deadline = None;
                    if self.dirty {
                        self.dirty = false;
                        self.last_sent_at = Some(tokio::time::Instant::now());
                        self.refresh_activity().await;
                    }
                }
                _ = maintenance_fut => {
                    let now_unix = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_secs();

                    // If the track is playing, has a known length and the Discord time passed that length (the bar reached 100%),
                    // while the player is still playing (e.g. the track looped without an explicit notification), update the position.
                    if self.enabled
                        && self.playback_state == PlaybackState::Playing
                        && self.current_duration_ms > 0
                    {
                        if let Some(start_t) = self.last_start_unix {
                            let dur_secs = self.current_duration_ms / 1000;
                            if dur_secs > 0 && now_unix > start_t + dur_secs + 1 {
                                self.current_position_ms = 0;
                                self.last_start_unix = Some(now_unix);
                                self.dirty = true;
                                self.schedule_flush(&mut flush_deadline);
                            }
                        }
                    }

                    // If Discord RPC is on but not connected yet (e.g. Vesktop/Discord started later),
                    // probe the socket in the background with exponential backoff up to 60 s.
                    if self.enabled
                        && self.writer.is_none()
                        && self.current_track.is_some()
                        && self.playback_state != PlaybackState::Stopped
                        && self.try_connect().await
                    {
                        self.last_sent_at = Some(tokio::time::Instant::now());
                        self.refresh_activity().await;
                    }
                }
            }
        }
    }

    fn next_nonce(&mut self) -> String {
        self.nonce_counter += 1;
        self.nonce_counter.to_string()
    }

    /// Publishes the worker-owned fields (`connected`, `current_activity`). `enabled` and `client_id`
    /// belong to the controller, which writes them before sending the command: the worker's copies
    /// lag behind (e.g. during an 800 ms handshake) and must never overwrite a newer setting.
    fn update_shared_status(&self) {
        if let Ok(mut st) = self.status.write() {
            if !st.enabled {
                st.connected = false;
                st.current_activity = None;
                return;
            }
            st.connected = self.writer.is_some();
            st.current_activity = self.current_track.as_ref().map(|t| {
                if !t.artist.is_empty() {
                    format!("{} - {}", t.artist, t.title)
                } else {
                    t.title.clone()
                }
            });
        }
    }

    fn disconnect(&mut self) {
        self.writer = None;
        self.update_shared_status();
    }

    async fn try_connect(&mut self) -> bool {
        if self.writer.is_some() {
            return true;
        }

        if let Some(deadline) = self.next_connect_at {
            if tokio::time::Instant::now() < deadline {
                return false;
            }
        }

        // ~130 `exists()` and `read_dir` checks, so off the Tokio threads.
        let candidates = tokio::task::spawn_blocking(find_discord_socket_candidates)
            .await
            .unwrap_or_default();
        for path in candidates {
            if !path.exists() {
                continue;
            }
            info!("Trying to connect to the Discord IPC socket: {:?}", path);
            match UnixStream::connect(&path).await {
                Ok(mut stream) => {
                    // Send the handshake (opcode 0)
                    let handshake_payload = serde_json::json!({
                        "v": 1,
                        "client_id": self.client_id
                    })
                    .to_string();

                    if let Err(e) = send_ipc_frame(&mut stream, 0, &handshake_payload).await {
                        debug!("Failed to send the handshake to {:?}: {}", path, e);
                        continue;
                    }

                    // Read the response (opcode 1 - READY) with a timeout
                    let read_res = tokio::time::timeout(
                        Duration::from_millis(800),
                        read_ipc_frame(&mut stream),
                    )
                    .await;

                    match read_res {
                        Ok(Ok((1, _payload))) => {
                            info!("Connected to Discord RPC via {:?}", path);
                            let (read_half, write_half) = stream.into_split();
                            tokio::spawn(async move {
                                let mut reader = read_half;
                                while let Ok((opcode, _)) = read_ipc_frame(&mut reader).await {
                                    tracing::trace!("Discord IPC response opcode {}", opcode);
                                }
                            });
                            self.writer = Some(write_half);
                            self.reset_reconnect_backoff();
                            self.update_shared_status();
                            return true;
                        }

                        Ok(Ok((opcode, payload))) => {
                            debug!(
                                "Unexpected Discord IPC response (opcode {}): {}",
                                opcode, payload
                            );
                        }
                        Ok(Err(e)) => {
                            debug!(
                                "Failed to read the handshake response from {:?}: {}",
                                path, e
                            );
                        }
                        Err(_) => {
                            debug!("Handshake response from {:?} timed out", path);
                        }
                    }
                }
                Err(e) => {
                    debug!("Failed to connect to {:?}: {}", path, e);
                }
            }
        }

        let backoff = next_reconnect_backoff(self.reconnect_attempts);
        self.reconnect_attempts = self.reconnect_attempts.saturating_add(1);
        self.next_connect_at = Some(tokio::time::Instant::now() + backoff);
        self.update_shared_status();
        false
    }

    async fn refresh_activity(&mut self) {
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

        let now_unix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();

        let elapsed_secs = self.current_position_ms / 1000;
        let start_time = now_unix.saturating_sub(elapsed_secs);
        self.last_start_unix = Some(start_time);

        let activity = build_activity_payload(
            &track,
            self.playback_state,
            self.current_position_ms,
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
                self.disconnect();
            } else {
                info!("Sent the activity to Discord RPC: {}", track.title);
                self.update_shared_status();
            }
        }
    }

    async fn clear_discord_activity(&mut self) {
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
                self.disconnect();
            } else {
                debug!("Cleared the Discord RPC activity");
                self.update_shared_status();
            }
        }
    }
}
