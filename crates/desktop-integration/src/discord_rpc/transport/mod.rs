//! Discord IPC transport abstraction and portable binary frame codec.

use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

#[cfg(unix)]
mod unix;
#[cfg(unix)]
use unix as imp;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows as imp;

/// Timeout for writing one frame to the Discord IPC channel.
const IPC_WRITE_TIMEOUT: Duration = Duration::from_secs(2);

/// Timeout waiting for Discord's `READY` handshake frame.
pub(super) const HANDSHAKE_TIMEOUT: Duration = Duration::from_millis(800);

pub(in crate::discord_rpc) type BoxedIpcRead = Box<dyn AsyncRead + Unpin + Send>;
pub(in crate::discord_rpc) type BoxedIpcWrite = Box<dyn AsyncWrite + Unpin + Send>;

/// Connects to a local Discord IPC endpoint and completes the opcode-0 handshake.
pub(in crate::discord_rpc) async fn connect_and_handshake(
    client_id: &str,
) -> Option<(BoxedIpcRead, BoxedIpcWrite, String)> {
    imp::connect_and_handshake(client_id).await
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
