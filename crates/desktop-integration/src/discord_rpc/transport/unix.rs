//! Discord Unix domain socket discovery and connection handshake.

use super::{read_ipc_frame, send_ipc_frame, BoxedIpcRead, BoxedIpcWrite, HANDSHAKE_TIMEOUT};
use std::path::PathBuf;
use tokio::net::UnixStream;
use tracing::{debug, info};

fn find_discord_socket_candidates() -> Vec<PathBuf> {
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
    if let Some(uid) = crate::shell_ipc::current_uid() {
        let run_user = PathBuf::from(format!("/run/user/{uid}"));
        for i in 0..10 {
            candidates.push(run_user.join(format!("discord-ipc-{i}")));
        }
    }

    // 3. /tmp (Discord without XDG_RUNTIME_DIR): only sockets owned by the current
    //    user; a foreign socket in /tmp could intercept playback metadata.
    if let Some(uid) = crate::shell_ipc::current_uid() {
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

    let mut seen = std::collections::HashSet::new();
    let mut existing = Vec::new();
    for p in candidates {
        if p.exists() && seen.insert(p.clone()) {
            existing.push(p);
        }
    }
    existing
}

pub(super) async fn connect_and_handshake(
    client_id: &str,
) -> Option<(BoxedIpcRead, BoxedIpcWrite, String)> {
    let candidates = tokio::task::spawn_blocking(find_discord_socket_candidates)
        .await
        .unwrap_or_default();
    let handshake_payload = serde_json::json!({
        "v": 1,
        "client_id": client_id
    })
    .to_string();

    for path in candidates {
        if !path.exists() {
            continue;
        }
        info!("Trying to connect to the Discord IPC socket: {:?}", path);
        let mut stream = match UnixStream::connect(&path).await {
            Ok(s) => s,
            Err(e) => {
                debug!("Failed to connect to {:?}: {e}", path);
                continue;
            }
        };

        if let Err(e) = send_ipc_frame(&mut stream, 0, &handshake_payload).await {
            debug!("Failed to send the handshake to {:?}: {e}", path);
            continue;
        }

        let read_res = tokio::time::timeout(HANDSHAKE_TIMEOUT, read_ipc_frame(&mut stream)).await;
        match read_res {
            Ok(Ok((1, _payload))) => {
                let (read_half, write_half) = stream.into_split();
                return Some((
                    Box::new(read_half),
                    Box::new(write_half),
                    path.display().to_string(),
                ));
            }
            Ok(Ok((opcode, payload))) => {
                debug!("Unexpected Discord IPC response (opcode {opcode}): {payload}");
            }
            Ok(Err(e)) => {
                debug!("Failed to read the handshake response from {:?}: {e}", path);
            }
            Err(_) => {
                debug!("Handshake response from {:?} timed out", path);
            }
        }
    }
    None
}
