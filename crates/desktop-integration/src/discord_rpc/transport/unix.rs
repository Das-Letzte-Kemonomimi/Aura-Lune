//! Discord Unix domain socket discovery.

use super::{BoxedIpcRead, BoxedIpcWrite, handshake};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use tokio::net::UnixStream;
use tracing::{debug, info};

/// Where sandboxed clients put their sockets, below `$XDG_RUNTIME_DIR`.
const APP_DIRS: [&str; 6] = [
    "snap.discord",
    "snap.discord-canary",
    "app/com.discordapp.Discord",
    "app/com.discordapp.DiscordCanary",
    "app/dev.vencord.Vesktop",
    "app/io.github.spacingbat3.webcord",
];

fn sockets_in(dir: &Path) -> impl Iterator<Item = PathBuf> {
    (0..10).map(move |i| dir.join(format!("discord-ipc-{i}")))
}

fn find_discord_sockets() -> Vec<PathBuf> {
    let uid = audio_engine::private_dir::current_uid();
    let mut dirs = Vec::new();
    if let Some(base) = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from) {
        // Flatpak mounts a per-app xdg-run at $XDG_RUNTIME_DIR/.flatpak/<app_id>/xdg-run/
        // (Vesktop, WebCord, Discord and others).
        let flatpaks = std::fs::read_dir(base.join(".flatpak"));
        dirs.push(base.clone());
        dirs.extend(
            flatpaks
                .into_iter()
                .flatten()
                .flatten()
                .map(|app| app.path().join("xdg-run")),
        );
        dirs.extend(APP_DIRS.map(|dir| base.join(dir)));
    }
    // When XDG_RUNTIME_DIR is not set.
    let run_user = uid.map(|uid| PathBuf::from(format!("/run/user/{uid}")));
    dirs.extend(run_user.filter(|dir| !dirs.contains(dir)));

    let mut sockets: Vec<PathBuf> = dirs
        .iter()
        .flat_map(|dir| sockets_in(dir))
        .filter(|socket| socket.exists())
        .collect();
    // /tmp (Discord without XDG_RUNTIME_DIR): only sockets owned by the current user; a foreign
    // socket in /tmp could intercept playback metadata.
    sockets.extend(sockets_in(Path::new("/tmp")).filter(|socket| {
        std::fs::symlink_metadata(socket).is_ok_and(|meta| Some(meta.uid()) == uid)
    }));
    sockets
}

/// Connects to the first socket Discord answers on, and names it.
pub(in crate::discord_rpc) async fn connect(
    client_id: &str,
) -> Option<(BoxedIpcRead, BoxedIpcWrite, String)> {
    let sockets = tokio::task::spawn_blocking(find_discord_sockets)
        .await
        .unwrap_or_default();
    for socket in sockets {
        let endpoint = socket.display().to_string();
        info!("Trying to connect to the Discord IPC socket: {endpoint}");
        let stream = match UnixStream::connect(&socket).await {
            Ok(stream) => stream,
            Err(e) => {
                debug!("Failed to connect to {endpoint}: {e}");
                continue;
            }
        };
        if let Some((reader, writer)) = handshake(stream, &endpoint, client_id).await {
            return Some((reader, writer, endpoint));
        }
    }
    None
}
