//! Background Discord RPC worker loop: what is playing, and when Discord is told.

mod activity;
mod connection;

use super::{DEFAULT_DISCORD_CLIENT_ID, DiscordRpcCommand, DiscordRpcStatus, DiscordTrackInfo};
use connection::Connection;
use domain::PlaybackState;
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tokio::time::Instant;
use tracing::info;

/// How long a new track waits for its cover before it is sent with the logo.
const COVER_WAIT: Duration = Duration::from_secs(4);
/// Micro-bursts of commands (UpdateTrack + UpdatePlayback) within this time become one frame.
const SETTLE: Duration = Duration::from_millis(60);
/// Shortest time between two frames, e.g. during fast seeking. Discord's gateway takes 5 per 20 s.
const MIN_SEND_INTERVAL: Duration = Duration::from_millis(1000);
/// A reported position this far from the one Discord shows is sent again.
const JUMP_MS: u64 = 2500;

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

/// How long until Discord's progress bar has passed the end of a track that started at
/// `start_unix`; the bar has to be reset if the track is still playing by then.
fn time_until_overrun(start_unix: u64, duration_ms: u64, now_unix: u64) -> Option<Duration> {
    let duration_secs = duration_ms / 1000;
    (duration_secs > 0)
        .then(|| Duration::from_secs((start_unix + duration_secs + 2).saturating_sub(now_unix)))
}

async fn sleep_until(deadline: Option<Instant>) {
    match deadline {
        Some(deadline) => tokio::time::sleep_until(deadline).await,
        None => std::future::pending().await,
    }
}

/// Internal worker that handles the Discord IPC transport.
pub(super) struct DiscordRpcWorker {
    enabled: bool,
    client_id: String,
    connection: Option<Connection>,
    /// Counts connections, so a late report about an old one is ignored.
    connections_made: u64,
    closed_tx: UnboundedSender<u64>,
    closed_rx: UnboundedReceiver<u64>,
    reconnect_attempts: u32,
    next_connect_at: Option<Instant>,
    status: Arc<RwLock<DiscordRpcStatus>>,
    current_track: Option<DiscordTrackInfo>,
    playback_state: PlaybackState,
    duration_ms: u64,
    /// The position reported last, and when that was.
    position_ms: u64,
    position_at: Instant,
    /// When the song started according to the progress bar Discord shows. Only while it plays:
    /// a paused song has no bar, and time spent paused is not time played.
    shown_start_unix: Option<u64>,
    nonce_counter: u64,
    /// When the changes that Discord does not know yet are sent.
    flush_at: Option<Instant>,
    last_sent_at: Option<Instant>,
    /// Set while a new track is held back for its cover.
    cover_hold: Option<Instant>,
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
            connection: None,
            connections_made: 0,
            closed_tx,
            closed_rx,
            reconnect_attempts: 0,
            next_connect_at: None,
            status,
            current_track: None,
            playback_state: PlaybackState::Stopped,
            duration_ms: 0,
            position_ms: 0,
            position_at: Instant::now(),
            shown_start_unix: None,
            nonce_counter: 0,
            flush_at: None,
            last_sent_at: None,
            cover_hold: None,
        }
    }

    pub(super) async fn run(&mut self, mut rx: UnboundedReceiver<DiscordRpcCommand>) {
        if self.enabled {
            self.try_connect().await;
        }
        loop {
            let reconnect_at = self.next_connect_at.filter(|_| self.lacks_connection());
            let overrun_at = self.overrun_in().map(|wait| Instant::now() + wait);
            let maintenance_at = reconnect_at.into_iter().chain(overrun_at).min();
            tokio::select! {
                command = rx.recv() => match command {
                    Some(command) => self.handle(command).await,
                    None => break,
                },
                Some(id) = self.closed_rx.recv() => {
                    if self.connection.as_ref().is_some_and(|c| c.id == id) {
                        info!("Discord closed the connection");
                        self.connection_lost();
                    }
                }
                () = sleep_until(self.flush_at) => {
                    self.flush_at = None;
                    self.cover_hold = None;
                    self.last_sent_at = Some(Instant::now());
                    self.refresh_activity().await;
                }
                () = sleep_until(maintenance_at) => self.maintain().await,
            }
        }
    }

    async fn handle(&mut self, command: DiscordRpcCommand) {
        match command {
            DiscordRpcCommand::UpdateTrack {
                track,
                awaiting_cover,
            } => self.update_track(track, awaiting_cover),
            DiscordRpcCommand::ResolveCover { track, art_url } => {
                self.resolve_cover(&track, art_url);
            }
            DiscordRpcCommand::UpdatePlayback {
                state,
                position_ms,
                duration_ms,
            } => {
                let state_changed = self.playback_state != state;
                self.playback_state = state;
                if state != PlaybackState::Playing {
                    self.shown_start_unix = None;
                }
                let duration_changed = duration_ms > 0 && duration_ms != self.duration_ms;
                if duration_changed {
                    self.duration_ms = duration_ms;
                }
                if self.move_to(position_ms) || state_changed || duration_changed {
                    self.schedule_flush();
                }
            }
            DiscordRpcCommand::UpdatePosition(position_ms) => {
                if self.move_to(position_ms) {
                    self.schedule_flush();
                }
            }
            DiscordRpcCommand::TrackLooped => {
                self.set_position(0);
                self.shown_start_unix = None;
                self.schedule_flush();
            }
            DiscordRpcCommand::ClearActivity => {
                self.playback_state = PlaybackState::Stopped;
                self.clear_activity().await;
            }
            DiscordRpcCommand::SetEnabled(enabled) => {
                self.enabled = enabled;
                self.update_shared_status();
                self.reset_reconnect_backoff();
                if enabled {
                    self.try_connect().await;
                    self.schedule_flush();
                } else {
                    self.clear_activity().await;
                    self.disconnect();
                }
            }
            DiscordRpcCommand::SetClientId(id) => {
                let id = match id.trim() {
                    "" => DEFAULT_DISCORD_CLIENT_ID,
                    id => id,
                };
                if id == self.client_id {
                    return;
                }
                self.client_id = id.to_string();
                self.reset_reconnect_backoff();
                self.disconnect();
                if self.enabled {
                    self.try_connect().await;
                    self.schedule_flush();
                }
            }
        }
    }

    fn update_track(&mut self, mut track: DiscordTrackInfo, awaiting_cover: bool) {
        let previous = self
            .current_track
            .as_ref()
            .filter(|previous| same_track(previous, &track));
        let is_new = previous.is_none();
        if track.art_url.is_none() {
            track.art_url = previous.and_then(|previous| previous.art_url.clone());
        }
        if is_new {
            self.position_at = Instant::now();
            // The previous track's start says nothing about this one: the overrun check would
            // reset the position while it is held.
            self.shown_start_unix = None;
        }
        if is_new || track.art_url.is_some() {
            self.cover_hold = None;
        }
        if is_new && awaiting_cover && track.art_url.is_none() {
            self.cover_hold = Some(Instant::now() + COVER_WAIT);
            // A flush already due would send the track without its cover.
            self.flush_at = None;
        }
        // A station has no length, and must not keep that of the last song.
        if is_new || track.duration_ms > 0 {
            self.duration_ms = track.duration_ms;
        }
        if self.playback_state == PlaybackState::Stopped {
            self.playback_state = PlaybackState::Playing;
        }
        if self.current_track.as_ref() != Some(&track) {
            self.current_track = Some(track);
            self.reset_reconnect_backoff();
            self.schedule_flush();
        }
    }

    fn resolve_cover(&mut self, track: &DiscordTrackInfo, art_url: Option<String>) {
        let Some(current) = self
            .current_track
            .as_mut()
            .filter(|current| same_track(current, track))
        else {
            return;
        };
        let is_new_art = art_url.is_some() && art_url != current.art_url;
        if is_new_art {
            current.art_url = art_url;
        }
        let was_held = self.cover_hold.take().is_some();
        if is_new_art || was_held {
            self.schedule_flush();
        }
    }

    /// Takes over a reported position and returns whether Discord shows another one.
    fn move_to(&mut self, position_ms: u64) -> bool {
        let expected_ms = match self.shown_start_unix {
            Some(start) => unix_now().saturating_sub(start) * 1000,
            None => self.live_position_ms(),
        };
        self.set_position(position_ms);
        expected_ms.abs_diff(position_ms) > JUMP_MS
    }

    fn set_position(&mut self, position_ms: u64) {
        self.position_ms = position_ms;
        self.position_at = Instant::now();
    }

    /// The reported position, moved on by the time that has passed while playing.
    fn live_position_ms(&self) -> u64 {
        if self.playback_state != PlaybackState::Playing {
            return self.position_ms;
        }
        self.position_ms + self.position_at.elapsed().as_millis() as u64
    }

    /// Plans to tell Discord, unless an earlier time is planned already.
    fn schedule_flush(&mut self) {
        let settled = Instant::now() + SETTLE;
        let allowed = self.last_sent_at.map(|sent| sent + MIN_SEND_INTERVAL);
        let at = [allowed, self.cover_hold]
            .into_iter()
            .flatten()
            .fold(settled, Instant::max);
        self.flush_at = Some(self.flush_at.map_or(at, |planned| planned.min(at)));
    }

    /// Whether there is something to show, but no connection to Discord.
    fn lacks_connection(&self) -> bool {
        self.enabled
            && self.connection.is_none()
            && self.current_track.is_some()
            && self.playback_state != PlaybackState::Stopped
    }

    fn overrun_in(&self) -> Option<Duration> {
        if !self.enabled || self.playback_state != PlaybackState::Playing {
            return None;
        }
        time_until_overrun(self.shown_start_unix?, self.duration_ms, unix_now())
    }

    async fn maintain(&mut self) {
        // Discord's bar has reached the end while the player is still playing (e.g. the track
        // looped without an explicit notification): start it again.
        if self.overrun_in() == Some(Duration::ZERO) {
            self.set_position(0);
            self.shown_start_unix = Some(unix_now());
            self.schedule_flush();
        }
        // Discord may have been started later: probe its socket with exponential backoff up to 60 s.
        if self.lacks_connection() && self.try_connect().await {
            self.last_sent_at = Some(Instant::now());
            self.refresh_activity().await;
        }
    }
}

#[cfg(test)]
#[path = "worker_test.rs"]
mod tests;
