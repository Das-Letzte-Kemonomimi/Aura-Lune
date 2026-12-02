//! Discord Unix domain socket discovery and IPC binary frame codec.

use std::path::PathBuf;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Timeout for writing one frame to the Discord socket.
const IPC_WRITE_TIMEOUT: Duration = Duration::from_secs(2);

/// Returns the list of candidate Discord Unix IPC socket paths on Linux.
pub(super) fn find_discord_socket_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();

    // 1. $XDG_RUNTIME_DIR
    if let Ok(runtime_dir) = std::env::var("XDG_RUNTIME_DIR") {
        let base = PathBuf::from(&runtime_dir);
        for i in 0..10 {
            candidates.push(base.join(format!("discord-ipc-{i}")));
        }

        // Paths for Flatpak clients (Vesktop, WebCord, Discord and others):
        // Flatpak mounts a per-app xdg-run at $XDG_RUNTIME_DIR/.flatpak/<app_id>/xdg-run/
        let flatpak_dir = base.join(".flatpak");
        if flatpak_dir.is_dir() {
            if let Ok(entries) = std::fs::read_dir(&flatpak_dir) {
                for entry in entries.flatten() {
                    let app_xdg_run = entry.path().join("xdg-run");
                    if app_xdg_run.is_dir() {
                        for i in 0..10 {
                            candidates.push(app_xdg_run.join(format!("discord-ipc-{i}")));
                        }
                    }
                }
            }
        }

        let app_prefixes = [
            "snap.discord",
            "snap.discord-canary",
            ".flatpak/dev.vencord.Vesktop/xdg-run",
            ".flatpak/com.discordapp.Discord/xdg-run",
            ".flatpak/com.discordapp.DiscordCanary/xdg-run",
            ".flatpak/io.github.spacingbat3.webcord/xdg-run",
            "app/com.discordapp.Discord",
            "app/com.discordapp.DiscordCanary",
            "app/dev.vencord.Vesktop",
            "app/io.github.spacingbat3.webcord",
        ];
        for prefix in &app_prefixes {
            for i in 0..10 {
                candidates.push(base.join(prefix).join(format!("discord-ipc-{i}")));
            }
        }
    }

    // 2. /run/user/<UID> (when XDG_RUNTIME_DIR is not set)
    if let Some(uid) = crate::runtime_dir::current_uid() {
        let run_user = PathBuf::from(format!("/run/user/{uid}"));
        for i in 0..10 {
            candidates.push(run_user.join(format!("discord-ipc-{i}")));
        }
    }

    // 3. /tmp (Discord without XDG_RUNTIME_DIR): only sockets owned by the current
    //    user; a foreign socket in /tmp could intercept playback metadata.
    if let Some(uid) = crate::runtime_dir::current_uid() {
        for i in 0..10 {
            let p = PathBuf::from(format!("/tmp/discord-ipc-{i}"));
            let owned = std::fs::symlink_metadata(&p)
                .map(|m| std::os::unix::fs::MetadataExt::uid(&m) == uid)
                .unwrap_or(false);
            if owned {
                candidates.push(p);
            }
        }
    }

    // Return only unique paths that actually exist on the system
    let mut seen = std::collections::HashSet::new();
    let mut existing = Vec::new();
    for p in candidates {
        if p.exists() && seen.insert(p.clone()) {
            existing.push(p);
        }
    }

    existing
}

/// Writes a binary Discord IPC protocol frame:
/// [opcode: u32 LE][length: u32 LE][payload JSON UTF-8]
pub(super) async fn send_ipc_frame<W>(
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

/// Reads a single binary Discord IPC frame from the socket.
pub(super) async fn read_ipc_frame<R>(reader: &mut R) -> std::io::Result<(u32, String)>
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
