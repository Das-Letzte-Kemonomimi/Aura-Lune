//! Discord Rich Presence (RPC) client.
//!
//! Communication is non-blocking over the local Discord IPC transport
//! (`discord-ipc-0` .. `discord-ipc-9` Unix sockets on Unix, named pipes on Windows).

mod activity;
mod transport;
mod worker;

pub use activity::build_activity_payload;
use domain::PlaybackState;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::sync::mpsc::{self, UnboundedSender};
use worker::DiscordRpcWorker;

/// The officially registered Discord Application ID for Auralune ("Listening to Auralune").
pub const DEFAULT_DISCORD_CLIENT_ID: &str = "1563876157387186226";

/// Track information sent to the Discord RPC status.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct DiscordTrackInfo {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: u64,
    pub art_url: Option<String>,
}

/// Connection status with the Discord client.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscordRpcStatus {
    pub enabled: bool,
    pub connected: bool,
    pub client_id: String,
    pub current_activity: Option<String>,
}

/// Internal commands sent to the Discord RPC worker loop.
pub(super) enum DiscordRpcCommand {
    UpdateTrack {
        track: DiscordTrackInfo,
        /// A cover lookup is running and will report with `ResolveCover`.
        awaiting_cover: bool,
    },
    /// The end of a cover lookup started for `track`.
    ResolveCover {
        track: DiscordTrackInfo,
        art_url: Option<String>,
    },
    UpdatePlayback {
        state: PlaybackState,
        position_ms: u64,
        duration_ms: u64,
    },
    UpdatePosition(u64),
    TrackLooped,
    ClearActivity,
    SetEnabled(bool),
    SetClientId(String),
}

/// Discord RPC controller that manages the user's Discord activity.
pub struct DiscordRpcController {
    tx: UnboundedSender<DiscordRpcCommand>,
    status: Arc<RwLock<DiscordRpcStatus>>,
}

impl DiscordRpcController {
    /// Creates and starts the Discord RPC controller in the background on the given or current Tokio handle.
    pub fn start(
        handle: Option<&tokio::runtime::Handle>,
        enabled: bool,
        client_id: Option<String>,
    ) -> Arc<Self> {
        let initial_client_id = client_id
            .filter(|id| !id.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_DISCORD_CLIENT_ID.to_string());

        let status = Arc::new(RwLock::new(DiscordRpcStatus {
            enabled,
            connected: false,
            client_id: initial_client_id.clone(),
            current_activity: None,
        }));

        let (tx, rx) = mpsc::unbounded_channel();
        let status_clone = status.clone();

        let spawner = handle
            .cloned()
            .or_else(|| tokio::runtime::Handle::try_current().ok());

        if let Some(h) = spawner {
            h.spawn(async move {
                let mut worker = DiscordRpcWorker::new(enabled, initial_client_id, status_clone);
                worker.run(rx).await;
            });
        } else {
            tracing::warn!("Cannot start DiscordRpcWorker: no active Tokio runtime");
        }

        Arc::new(Self { tx, status })
    }

    /// Updates the metadata of the playing track.
    pub fn update_track(&self, info: DiscordTrackInfo) {
        let _ = self.tx.send(DiscordRpcCommand::UpdateTrack {
            track: info,
            awaiting_cover: false,
        });
    }

    /// Like [`Self::update_track`] while a cover is still being looked up: a new track is held
    /// back for a few seconds so Discord gets it once, with the cover. The lookup must end with
    /// [`Self::resolve_cover`].
    pub fn update_track_awaiting_cover(&self, info: DiscordTrackInfo) {
        let _ = self.tx.send(DiscordRpcCommand::UpdateTrack {
            track: info,
            awaiting_cover: true,
        });
    }

    /// Reports the end of a cover lookup. Ignored when another track is playing by now.
    pub fn resolve_cover(&self, info: DiscordTrackInfo, art_url: Option<String>) {
        let _ = self.tx.send(DiscordRpcCommand::ResolveCover {
            track: info,
            art_url,
        });
    }

    /// Updates the playback state (Playing, Paused, Stopped) with the position.
    pub fn update_playback_status(&self, state: PlaybackState, position_ms: u64, duration_ms: u64) {
        let _ = self.tx.send(DiscordRpcCommand::UpdatePlayback {
            state,
            position_ms,
            duration_ms,
        });
    }

    /// Reports a time jump (seek).
    pub fn update_position(&self, position_ms: u64) {
        let _ = self.tx.send(DiscordRpcCommand::UpdatePosition(position_ms));
    }

    /// Reports that the track looped back to the start (Repeat Track / Loop).
    pub fn track_looped(&self) {
        let _ = self.tx.send(DiscordRpcCommand::TrackLooped);
    }

    /// Clears the activity status on Discord.
    pub fn clear_activity(&self) {
        let _ = self.tx.send(DiscordRpcCommand::ClearActivity);
    }

    /// Turns Discord RPC on or off.
    pub fn set_enabled(&self, enabled: bool) {
        if let Ok(mut s) = self.status.write() {
            s.enabled = enabled;
            if !enabled {
                s.connected = false;
                s.current_activity = None;
            }
        }
        let _ = self.tx.send(DiscordRpcCommand::SetEnabled(enabled));
    }

    /// Changes the Discord Application ID.
    pub fn set_client_id(&self, client_id: String) {
        if let Ok(mut s) = self.status.write() {
            s.client_id = client_id.clone();
        }
        let _ = self.tx.send(DiscordRpcCommand::SetClientId(client_id));
    }

    /// Returns the current Discord RPC status for display in the UI.
    pub fn get_status(&self) -> DiscordRpcStatus {
        self.status
            .read()
            .map(|s| s.clone())
            .unwrap_or_else(|_| DiscordRpcStatus {
                enabled: false,
                connected: false,
                client_id: DEFAULT_DISCORD_CLIENT_ID.to_string(),
                current_activity: None,
            })
    }
}

/// Exponential backoff between Discord IPC reconnect attempts: 1.5 s doubled up to 60 s.
pub fn next_reconnect_backoff(failed_attempts: u32) -> Duration {
    let shift = failed_attempts.min(6);
    let ms = 1_500u64.saturating_mul(1u64 << shift).min(60_000);
    Duration::from_millis(ms)
}
