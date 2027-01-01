//! Connecting to Discord, and trying again when it goes away.

use super::DiscordRpcWorker;
use crate::discord_rpc::next_reconnect_backoff;
use crate::discord_rpc::transport::{BoxedIpcRead, BoxedIpcWrite, connect, read_ipc_frame};
use audio_engine::sync::RwLockExt;
use tokio::task::JoinHandle;
use tokio::time::Instant;
use tracing::{info, trace};

pub(super) struct Connection {
    pub(super) id: u64,
    pub(super) writer: BoxedIpcWrite,
    /// Reads Discord's answers and reports when it closes the connection.
    reader: JoinHandle<()>,
}

impl Drop for Connection {
    fn drop(&mut self) {
        // It holds the other half of the connection, which stays open until it is gone.
        self.reader.abort();
    }
}

impl DiscordRpcWorker {
    /// Publishes the worker-owned fields (`connected`, `current_activity`). `enabled` and `client_id`
    /// belong to the controller, which writes them before sending the command: the worker's copies
    /// lag behind (e.g. during an 800 ms handshake) and must never overwrite a newer setting.
    pub(super) fn update_shared_status(&self) {
        let mut status = self.status.write_safe();
        if !status.enabled {
            status.connected = false;
            status.current_activity = None;
            return;
        }
        status.connected = self.connection.is_some();
        status.current_activity = self.current_track.as_ref().map(|track| {
            if track.artist.is_empty() {
                track.title.clone()
            } else {
                format!("{} - {}", track.artist, track.title)
            }
        });
    }

    pub(super) fn disconnect(&mut self) {
        self.connection = None;
        self.update_shared_status();
    }

    /// Discord went away: shows that at once and tries again soon.
    pub(super) fn connection_lost(&mut self) {
        self.disconnect();
        self.reconnect_attempts = 0;
        self.schedule_reconnect();
    }

    pub(super) fn reset_reconnect_backoff(&mut self) {
        self.reconnect_attempts = 0;
        self.next_connect_at = None;
    }

    fn schedule_reconnect(&mut self) {
        let backoff = next_reconnect_backoff(self.reconnect_attempts);
        self.reconnect_attempts = self.reconnect_attempts.saturating_add(1);
        self.next_connect_at = Some(Instant::now() + backoff);
    }

    /// Takes over a connection whose handshake is done.
    pub(super) fn attach(&mut self, mut read_half: BoxedIpcRead, writer: BoxedIpcWrite) {
        self.connections_made += 1;
        let id = self.connections_made;
        let closed = self.closed_tx.clone();
        let reader = tokio::spawn(async move {
            while let Ok((opcode, _)) = read_ipc_frame(&mut read_half).await {
                trace!("Discord IPC response opcode {opcode}");
            }
            let _ = closed.send(id);
        });
        self.connection = Some(Connection { id, writer, reader });
        self.reset_reconnect_backoff();
        self.update_shared_status();
    }

    /// Whether Discord is connected, after an attempt to connect if one is due.
    pub(super) async fn try_connect(&mut self) -> bool {
        if self.connection.is_some() {
            return true;
        }
        if self.next_connect_at.is_some_and(|at| Instant::now() < at) {
            return false;
        }
        let Some((read_half, write_half, endpoint)) = connect(&self.client_id).await else {
            self.schedule_reconnect();
            self.update_shared_status();
            return false;
        };
        info!("Connected to Discord RPC via {endpoint}");
        self.attach(read_half, write_half);
        true
    }
}
