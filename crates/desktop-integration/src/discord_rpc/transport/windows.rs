//! Discord Windows named-pipe transport (`\\.\pipe\discord-ipc-{0..9}`).

use super::{read_ipc_frame, send_ipc_frame, BoxedIpcRead, BoxedIpcWrite, HANDSHAKE_TIMEOUT};
use tokio::net::windows::named_pipe::ClientOptions;
use tracing::{debug, info};

pub(super) async fn connect_and_handshake(
    client_id: &str,
) -> Option<(BoxedIpcRead, BoxedIpcWrite, String)> {
    let handshake_payload = serde_json::json!({
        "v": 1,
        "client_id": client_id
    })
    .to_string();

    for i in 0..10 {
        let pipe_name = format!(r"\\.\pipe\discord-ipc-{i}");
        let mut client = match ClientOptions::new().open(&pipe_name) {
            Ok(c) => c,
            Err(_) => continue,
        };
        info!("Trying to connect to the Discord IPC pipe: {pipe_name}");

        if let Err(e) = send_ipc_frame(&mut client, 0, &handshake_payload).await {
            debug!("Failed to send the handshake to {pipe_name}: {e}");
            continue;
        }

        let read_res = tokio::time::timeout(HANDSHAKE_TIMEOUT, read_ipc_frame(&mut client)).await;
        match read_res {
            Ok(Ok((1, _payload))) => {
                let (read_half, write_half) = tokio::io::split(client);
                return Some((Box::new(read_half), Box::new(write_half), pipe_name));
            }
            Ok(Ok((opcode, payload))) => {
                debug!("Unexpected Discord IPC response (opcode {opcode}): {payload}");
            }
            Ok(Err(e)) => {
                debug!("Failed to read the handshake response from {pipe_name}: {e}");
            }
            Err(_) => {
                debug!("Handshake response from {pipe_name} timed out");
            }
        }
    }
    None
}
