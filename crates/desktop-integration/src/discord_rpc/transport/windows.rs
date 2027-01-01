//! Discord Windows named-pipe transport (`\\.\pipe\discord-ipc-{0..9}`).

use super::{BoxedIpcRead, BoxedIpcWrite, handshake};
use tokio::net::windows::named_pipe::ClientOptions;
use tracing::info;

/// Connects to the first pipe Discord answers on, and names it.
pub(in crate::discord_rpc) async fn connect(
    client_id: &str,
) -> Option<(BoxedIpcRead, BoxedIpcWrite, String)> {
    for i in 0..10 {
        let pipe_name = format!(r"\\.\pipe\discord-ipc-{i}");
        let Ok(client) = ClientOptions::new().open(&pipe_name) else {
            continue;
        };
        info!("Trying to connect to the Discord IPC pipe: {pipe_name}");
        if let Some((reader, writer)) = handshake(client, &pipe_name, client_id).await {
            return Some((reader, writer, pipe_name));
        }
    }
    None
}
