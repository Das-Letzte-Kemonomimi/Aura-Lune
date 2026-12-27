//! Background Discord RPC worker loop and connection state management.

mod activity;
mod connection;

use super::activity::build_activity_payload;
use super::transport::{
    BoxedIpcRead, BoxedIpcWrite, connect_and_handshake, read_ipc_frame, send_ipc_frame,
};
use super::{
    DEFAULT_DISCORD_CLIENT_ID, DiscordRpcCommand, DiscordRpcStatus, DiscordTrackInfo,
    next_reconnect_backoff,
};
use domain::PlaybackState;
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tokio::task::JoinHandle;
use tracing::{debug, info};

use activity::time_until_overrun;

/// How long a new track waits for its cover before it is sent with the logo.
const COVER_WAIT: Duration = Duration::from_secs(4);

fn same_track(a: &DiscordTrackInfo, b: &DiscordTrackInfo) -> bool {
    let same = |x: &str, y: &str| x.trim().eq_ignore_ascii_case(y.trim());
    same(&a.title, &b.title) && same(&a.artist, &b.artist) && same(&a.album, &b.album)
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
    /// Since when `current_position_ms` has been advancing.
    position_at: tokio::time::Instant,
    /// Set while a new track is held back for its cover.
    cover_hold: Option<tokio::time::Instant>,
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
            position_at: tokio::time::Instant::now(),
            cover_hold: None,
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

    fn set_position(&mut self, position_ms: u64) {
        self.current_position_ms = position_ms;
        self.position_at = tokio::time::Instant::now();
    }

    /// The reported position, moved on by the time that has passed while playing.
    fn live_position_ms(&self) -> u64 {
        if self.playback_state != PlaybackState::Playing {
            return self.current_position_ms;
        }
        self.current_position_ms + self.position_at.elapsed().as_millis() as u64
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
        let target = self.cover_hold.map_or(target, |hold| target.max(hold));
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
                        DiscordRpcCommand::UpdateTrack { mut track, awaiting_cover } => {
                            let previous = self
                                .current_track
                                .as_ref()
                                .filter(|prev| same_track(prev, &track));
                            let new_track = previous.is_none();
                            if track.art_url.is_none()
                                && let Some(prev) = previous
                            {
                                track.art_url = prev.art_url.clone();
                            }
                            if new_track {
                                self.position_at = tokio::time::Instant::now();
                                // The previous track's start says nothing about this one: the
                                // overrun check would reset the position while it is held.
                                self.last_start_unix = None;
                            }
                            if new_track || track.art_url.is_some() {
                                self.cover_hold = None;
                            }
                            if new_track && awaiting_cover && track.art_url.is_none() {
                                self.cover_hold = Some(tokio::time::Instant::now() + COVER_WAIT);
                                // A flush already due would send the track without its cover.
                                flush_deadline = None;
                            }
                            let track_changed = self.current_track.as_ref() != Some(&track);
                            // A station has no length, and must not keep that of the last song.
                            if new_track || track.duration_ms > 0 {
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
                        DiscordRpcCommand::ResolveCover { track, art_url } => {
                            if let Some(current) = self
                                .current_track
                                .as_mut()
                                .filter(|current| same_track(current, &track))
                            {
                                let new_art = art_url.is_some() && art_url != current.art_url;
                                if new_art {
                                    current.art_url = art_url;
                                }
                                let was_held = self.cover_hold.take().is_some();
                                if new_art || was_held {
                                    self.dirty = true;
                                    self.schedule_flush(&mut flush_deadline);
                                }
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
                            self.set_position(position_ms);
                            if state_changed || dur_changed || pos_jump {
                                self.dirty = true;
                                self.schedule_flush(&mut flush_deadline);
                            }
                        }
                        DiscordRpcCommand::UpdatePosition(pos) => {
                            let pos_jump = self.detect_position_jump(pos);
                            self.set_position(pos);
                            if pos_jump {
                                self.dirty = true;
                                self.schedule_flush(&mut flush_deadline);
                            }
                        }
                        DiscordRpcCommand::TrackLooped => {
                            self.set_position(0);
                            self.last_start_unix = None;
                            self.dirty = true;
                            self.schedule_flush(&mut flush_deadline);
                        }
                        DiscordRpcCommand::ClearActivity => {
                            self.playback_state = PlaybackState::Stopped;
                            self.dirty = false;
                            flush_deadline = None;
                            self.cover_hold = None;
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
                                self.cover_hold = None;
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
                    self.cover_hold = None;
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
                        && let Some(start_t) = self.last_start_unix {
                            let dur_secs = self.current_duration_ms / 1000;
                            if dur_secs > 0 && now_unix > start_t + dur_secs + 1 {
                                self.set_position(0);
                                self.last_start_unix = Some(now_unix);
                                self.dirty = true;
                                self.schedule_flush(&mut flush_deadline);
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
}

#[cfg(test)]
#[path = "worker_test.rs"]
mod tests;
