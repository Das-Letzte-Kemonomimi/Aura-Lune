//! Discord IPC transport abstraction and portable binary frame codec.

use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tracing::debug;

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub(super) use unix::connect;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub(super) use windows::connect;

/// Timeout for writing one frame to the Discord IPC channel.
const IPC_WRITE_TIMEOUT: Duration = Duration::from_secs(2);

/// Timeout waiting for Discord's `READY` handshake frame.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_millis(800);

pub(in crate::discord_rpc) type BoxedIpcRead = Box<dyn AsyncRead + Unpin + Send>;
pub(in crate::discord_rpc) type BoxedIpcWrite = Box<dyn AsyncWrite + Unpin + Send>;

/// The opcode-0 handshake on a fresh connection to `endpoint`. `None` when Discord is not the one
/// that answers.
async fn handshake(
    mut stream: impl AsyncRead + AsyncWrite + Unpin + Send + 'static,
    endpoint: &str,
    client_id: &str,
) -> Option<(BoxedIpcRead, BoxedIpcWrite)> {
    let hello = serde_json::json!({ "v": 1, "client_id": client_id }).to_string();
    if let Err(e) = send_ipc_frame(&mut stream, 0, &hello).await {
        debug!("Failed to send the handshake to {endpoint}: {e}");
        return None;
    }
    match tokio::time::timeout(HANDSHAKE_TIMEOUT, read_ipc_frame(&mut stream)).await {
        Ok(Ok((1, _))) => {
            let (read_half, write_half) = tokio::io::split(stream);
            return Some((Box::new(read_half), Box::new(write_half)));
        }
        Ok(Ok((opcode, payload))) => {
            debug!("Unexpected Discord IPC response (opcode {opcode}): {payload}");
        }
        Ok(Err(e)) => debug!("Failed to read the handshake response from {endpoint}: {e}"),
        Err(_) => debug!("Handshake response from {endpoint} timed out"),
    }
    None
}

/// Writes a binary Discord IPC protocol frame:
/// `[opcode: u32 LE][length: u32 LE][payload JSON UTF-8]`
pub(in crate::discord_rpc) async fn send_ipc_frame<W>(
    writer: &mut W,
    opcode: u32,
    payload: &str,
) -> std::io::Result<()>
where
    W: AsyncWriteExt + Unpin,
{
    let payload_bytes = payload.as_bytes();
    let length = payload_bytes.len() as u32;
    let mut header = [0u8; 8];
    header[0..4].copy_from_slice(&opcode.to_le_bytes());
    header[4..8].copy_from_slice(&length.to_le_bytes());

    // A hung Discord client must not block the integration thread forever.
    tokio::time::timeout(IPC_WRITE_TIMEOUT, async {
        writer.write_all(&header).await?;
        writer.write_all(payload_bytes).await?;
        writer.flush().await
    })
    .await
    .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "Discord IPC write timed out"))?
}

/// Reads a single binary Discord IPC frame from the transport.
pub(in crate::discord_rpc) async fn read_ipc_frame<R>(
    reader: &mut R,
) -> std::io::Result<(u32, String)>
where
    R: AsyncReadExt + Unpin,
{
    let mut header = [0u8; 8];
    reader.read_exact(&mut header).await?;
    let opcode = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
    let length = u32::from_le_bytes([header[4], header[5], header[6], header[7]]);

    if length > 1024 * 1024 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Discord IPC frame exceeds the 1 MB limit",
        ));
    }

    let mut payload = vec![0u8; length as usize];
    reader.read_exact(&mut payload).await?;
    let payload_str = String::from_utf8(payload)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;

    Ok((opcode, payload_str))
}
