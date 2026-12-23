//! Background Discord RPC worker loop and connection state management.

use super::activity::build_activity_payload;
use super::transport::{
    connect_and_handshake, read_ipc_frame, send_ipc_frame, BoxedIpcRead, BoxedIpcWrite,
};
use super::{
    next_reconnect_backoff, DiscordRpcCommand, DiscordRpcStatus, DiscordTrackInfo,
    DEFAULT_DISCORD_CLIENT_ID,
};
use domain::PlaybackState;
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::task::JoinHandle;
use tracing::{debug, info};

/// How long until Discord's progress bar has passed the end of a track that started at
/// `start_unix`; the bar has to be reset if the track is still playing by then.
fn time_until_overrun(start_unix: u64, duration_ms: u64, now_unix: u64) -> Option<Duration> {
    let duration_secs = duration_ms / 1000;
    (duration_secs > 0)
        .then(|| Duration::from_secs((start_unix + duration_secs + 2).saturating_sub(now_unix)))
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Internal worker that handles the Discord IPC transport.
pub(super) struct DiscordRpcWorker {
    enabled: bool,
    client_id: String,
    writer: Option<BoxedIpcWrite>,
    /// Reads Discord's answers and reports when it closes the connection.
    reader: Option<JoinHandle<()>>,
    /// Counts connections, so a late report about an old one is ignored.
    connection_id: u64,
    closed_tx: UnboundedSender<u64>,
    closed_rx: UnboundedReceiver<u64>,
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
        let (closed_tx, closed_rx) = unbounded_channel();
        Self {
            enabled,
            client_id,
            writer: None,
            reader: None,
            connection_id: 0,
            closed_tx,
            closed_rx,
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
        let now_unix = unix_now();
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
                    .and_then(|start| {
                        time_until_overrun(start, self.current_duration_ms, unix_now())
                    })
                    .map(|wait| now_instant + wait)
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
                Some(id) = self.closed_rx.recv() => {
                    if id == self.connection_id && self.writer.is_some() {
                        info!("Discord closed the connection");
                        self.connection_lost();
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
                    let now_unix = unix_now();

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
        if let Some(reader) = self.reader.take() {
            // It holds the other half of the connection, which stays open until it is gone.
            reader.abort();
        }
        self.update_shared_status();
    }

    /// Discord went away: shows that at once and tries again soon.
    fn connection_lost(&mut self) {
        self.disconnect();
        self.reconnect_attempts = 0;
        self.schedule_reconnect();
    }

    fn schedule_reconnect(&mut self) {
        let backoff = next_reconnect_backoff(self.reconnect_attempts);
        self.reconnect_attempts = self.reconnect_attempts.saturating_add(1);
        self.next_connect_at = Some(tokio::time::Instant::now() + backoff);
    }

    /// Takes over a connection whose handshake is done.
    fn attach(&mut self, mut read_half: BoxedIpcRead, write_half: BoxedIpcWrite) {
        self.connection_id += 1;
        let id = self.connection_id;
        let closed = self.closed_tx.clone();
        self.reader = Some(tokio::spawn(async move {
            while let Ok((opcode, _)) = read_ipc_frame(&mut read_half).await {
                tracing::trace!("Discord IPC response opcode {opcode}");
            }
            let _ = closed.send(id);
        }));
        self.writer = Some(write_half);
        self.reset_reconnect_backoff();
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

        if let Some((read_half, write_half, endpoint)) =
            connect_and_handshake(&self.client_id).await
        {
            info!("Connected to Discord RPC via {endpoint}");
            self.attach(read_half, write_half);
            return true;
        }

        self.schedule_reconnect();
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

        let now_unix = unix_now();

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
                self.connection_lost();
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
                self.connection_lost();
            } else {
                debug!("Cleared the Discord RPC activity");
                self.update_shared_status();
            }
        }
    }
}

#[cfg(test)]
#[path = "worker_test.rs"]
mod tests;
