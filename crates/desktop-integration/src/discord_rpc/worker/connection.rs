//! Connecting to Discord, and trying again when it goes away.

use super::*;

impl DiscordRpcWorker {
    /// Publishes the worker-owned fields (`connected`, `current_activity`). `enabled` and `client_id`
    /// belong to the controller, which writes them before sending the command: the worker's copies
    /// lag behind (e.g. during an 800 ms handshake) and must never overwrite a newer setting.
    pub(super) fn update_shared_status(&self) {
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

    pub(super) fn disconnect(&mut self) {
        self.writer = None;
        if let Some(reader) = self.reader.take() {
            // It holds the other half of the connection, which stays open until it is gone.
            reader.abort();
        }
        self.update_shared_status();
    }

    /// Discord went away: shows that at once and tries again soon.
    pub(super) fn connection_lost(&mut self) {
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
    pub(super) fn attach(&mut self, mut read_half: BoxedIpcRead, write_half: BoxedIpcWrite) {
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

    pub(super) async fn try_connect(&mut self) -> bool {
        if self.writer.is_some() {
            return true;
        }

        if let Some(deadline) = self.next_connect_at
            && tokio::time::Instant::now() < deadline
        {
            return false;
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
}
