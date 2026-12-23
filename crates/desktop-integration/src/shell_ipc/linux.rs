//! Linux runtime directory, Waybar JSON export, FIFO `ctl`, and Unix domain socket control IPC.

use super::{
    control_fifo_path, control_socket_path, current_uid, ensure_private_dir,
    execute_command_with_bridge, waybar_status_changed, waybar_status_path, WaybarStatus,
    WAYBAR_STATUS_FILE,
};
use crate::bridge::PlaybackHostBridge;
use audio_engine::AudioEngine;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::fs::{FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader as TokioBufReader};
use tokio::net::UnixListener;
use tokio::sync::{Notify, Semaphore};
use tracing::{debug, error, info, warn};

/// Maximum length of one command (bytes). Longer lines close the connection.
const MAX_COMMAND_LEN: u64 = 256;
/// Maximum number of simultaneous connections to the control socket.
const MAX_SOCKET_CONNECTIONS: usize = 8;

static RUNTIME_DIR_CACHE: OnceLock<PathBuf> = OnceLock::new();
/// Held during a write, so writes happen one after the other.
static WAYBAR_FILE: Mutex<WaybarFile> = Mutex::new(WaybarFile {
    last_written: None,
    closed: false,
});

struct WaybarFile {
    last_written: Option<WaybarStatus>,
    /// The app is quitting and has removed the file: a late write must not bring it back.
    closed: bool,
}

pub(super) fn runtime_dir_path() -> PathBuf {
    if let Some(cached) = RUNTIME_DIR_CACHE.get() {
        return cached.clone();
    }
    resolve_runtime_dir_path()
}

fn resolve_runtime_dir_path() -> PathBuf {
    match std::env::var_os("XDG_RUNTIME_DIR") {
        Some(dir) if !dir.is_empty() && Path::new(&dir).is_absolute() => {
            PathBuf::from(dir).join("auralune")
        }
        _ => {
            let uid = current_uid().unwrap_or(0);
            std::env::temp_dir().join(format!("auralune-{uid}"))
        }
    }
}

pub(super) fn ensure_runtime_dir() -> io::Result<PathBuf> {
    if let Some(dir) = RUNTIME_DIR_CACHE.get() {
        return Ok(dir.clone());
    }
    let dir = resolve_runtime_dir_path();
    ensure_private_dir(&dir)?;
    Ok(RUNTIME_DIR_CACHE.get_or_init(|| dir).clone())
}

pub(super) fn write_waybar_status(status: &WaybarStatus) -> io::Result<()> {
    let mut file = WAYBAR_FILE.lock().unwrap_or_else(PoisonError::into_inner);
    if file.closed || !waybar_status_changed(file.last_written.as_ref(), status) {
        return Ok(());
    }
    let dir = ensure_runtime_dir()?;
    write_waybar_status_to_path(status, &dir.join(WAYBAR_STATUS_FILE))?;
    file.last_written = Some(status.clone());
    Ok(())
}

pub(super) fn write_waybar_status_to_path(
    status: &WaybarStatus,
    target_path: &Path,
) -> io::Result<()> {
    let json_data = serde_json::to_string_pretty(status)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;

    // A name of its own for every write, so two of them never share a temporary file.
    static WRITES: AtomicU64 = AtomicU64::new(0);
    let write_id = WRITES.fetch_add(1, Ordering::Relaxed);
    let mut tmp_name = target_path.as_os_str().to_owned();
    tmp_name.push(format!(".tmp.{}.{write_id}", std::process::id()));
    let tmp_path = PathBuf::from(tmp_name);
    let write_tmp = || -> io::Result<()> {
        // O_EXCL (create_new) also refuses an existing symbolic link.
        let _ = fs::remove_file(&tmp_path);
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp_path)?;
        file.write_all(json_data.as_bytes())
    };
    if let Err(e) = write_tmp().and_then(|()| fs::rename(&tmp_path, target_path)) {
        let _ = fs::remove_file(&tmp_path);
        return Err(e);
    }

    debug!("Updated the Waybar status file: {}", target_path.display());
    Ok(())
}

pub(super) fn cleanup_waybar_status() {
    let mut file = WAYBAR_FILE.lock().unwrap_or_else(PoisonError::into_inner);
    file.last_written = None;
    file.closed = true;
    let p = waybar_status_path();
    match fs::remove_file(&p) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => error!("Failed to remove the Waybar status file: {e}"),
    }
}

pub(super) struct ControlIpcServerImpl {
    engine: Arc<AudioEngine>,
    bridge: Arc<dyn PlaybackHostBridge>,
    running: Arc<AtomicBool>,
    shutdown: Arc<Notify>,
    fifo_path: PathBuf,
    socket_path: PathBuf,
}

impl ControlIpcServerImpl {
    pub(super) fn with_bridge(
        engine: Arc<AudioEngine>,
        bridge: Arc<dyn PlaybackHostBridge>,
    ) -> Self {
        Self {
            engine,
            bridge,
            running: Arc::new(AtomicBool::new(true)),
            shutdown: Arc::new(Notify::new()),
            fifo_path: control_fifo_path(),
            socket_path: control_socket_path(),
        }
    }

    pub(super) fn start(&self, rt: &tokio::runtime::Runtime) {
        if let Err(e) = ensure_runtime_dir() {
            warn!("Private IPC directory unavailable ({e}), skipping control IPC");
            return;
        }

        // 1. FIFO on its own blocking thread (opening a FIFO blocks until a writer appears).
        let running_flag = self.running.clone();
        let engine_for_fifo = self.engine.clone();
        let bridge_for_fifo = self.bridge.clone();
        let fifo_path = self.fifo_path.clone();
        if let Err(e) = std::thread::Builder::new()
            .name("auralune-fifo-ipc".into())
            .spawn(move || {
                Self::run_fifo_listener(engine_for_fifo, bridge_for_fifo, running_flag, &fifo_path);
            })
        {
            error!("Failed to spawn the IPC FIFO listener thread: {e}");
        }

        // 2. Unix Domain Socket on the Tokio runtime.
        let running_flag_sock = self.running.clone();
        let shutdown = self.shutdown.clone();
        let engine_for_sock = self.engine.clone();
        let bridge_for_sock = self.bridge.clone();
        let socket_path = self.socket_path.clone();
        rt.spawn(async move {
            Self::run_socket_listener(
                engine_for_sock,
                bridge_for_sock,
                running_flag_sock,
                shutdown,
                &socket_path,
            )
            .await;
        });

        info!(
            "Control IPC initialised: FIFO={} and Socket={}",
            self.fifo_path.display(),
            self.socket_path.display()
        );
    }

    fn run_fifo_listener(
        engine: Arc<AudioEngine>,
        bridge: Arc<dyn PlaybackHostBridge>,
        running: Arc<AtomicBool>,
        fifo_path: &Path,
    ) {
        let _ = fs::remove_file(fifo_path);

        match Command::new("mkfifo")
            .arg("-m")
            .arg("600")
            .arg("--")
            .arg(fifo_path)
            .status()
        {
            Ok(s) if s.success() => {}
            Ok(s) => {
                warn!(
                    "mkfifo {} exited with code {:?}, IPC FIFO unavailable",
                    fifo_path.display(),
                    s.code()
                );
                return;
            }
            Err(e) => {
                warn!(
                    "Failed to run mkfifo for {}: {e}, IPC FIFO unavailable",
                    fifo_path.display()
                );
                return;
            }
        }
        if !is_own_private_fifo(fifo_path) {
            warn!(
                "{} is not a private FIFO of the current user, skipping the IPC FIFO",
                fifo_path.display()
            );
            return;
        }

        info!("FIFO ready to receive commands: {}", fifo_path.display());

        while running.load(Ordering::Relaxed) {
            match fs::OpenOptions::new().read(true).open(fifo_path) {
                Ok(file) => {
                    let mut reader = BufReader::new(file);
                    let mut line = String::new();
                    while running.load(Ordering::Relaxed) {
                        line.clear();
                        match (&mut reader).take(MAX_COMMAND_LEN + 1).read_line(&mut line) {
                            Ok(0) | Err(_) => break,
                            Ok(_) if line.len() as u64 > MAX_COMMAND_LEN => {
                                warn!("FIFO command too long, rejected");
                                break;
                            }
                            Ok(_) => {
                                let trimmed = line.trim();
                                if !trimmed.is_empty() {
                                    debug!("Received command from FIFO: '{trimmed}'");
                                    execute_command_with_bridge(&engine, bridge.as_ref(), trimmed);
                                }
                            }
                        }
                    }
                }
                Err(e) => {
                    if running.load(Ordering::Relaxed) {
                        debug!("Failed to open the FIFO: {e}");
                        std::thread::sleep(std::time::Duration::from_millis(500));
                    }
                }
            }
        }

        let _ = fs::remove_file(fifo_path);
    }

    async fn run_socket_listener(
        engine: Arc<AudioEngine>,
        bridge: Arc<dyn PlaybackHostBridge>,
        running: Arc<AtomicBool>,
        shutdown: Arc<Notify>,
        socket_path: &Path,
    ) {
        let _ = fs::remove_file(socket_path);

        let listener = match UnixListener::bind(socket_path) {
            Ok(l) => l,
            Err(e) => {
                warn!("Failed to bind socket {}: {e}", socket_path.display());
                return;
            }
        };
        if let Err(e) = fs::set_permissions(socket_path, fs::Permissions::from_mode(0o600)) {
            warn!(
                "Failed to restrict the permissions of socket {}: {e}",
                socket_path.display()
            );
        }

        info!(
            "Unix socket ready to receive commands: {}",
            socket_path.display()
        );

        let connections = Arc::new(Semaphore::new(MAX_SOCKET_CONNECTIONS));
        while running.load(Ordering::Relaxed) {
            let accepted = tokio::select! {
                res = listener.accept() => res,
                () = shutdown.notified() => break,
            };
            let stream = match accepted {
                Ok((stream, _)) => stream,
                Err(e) => {
                    debug!("accept error on the IPC socket: {e}");
                    continue;
                }
            };
            let Ok(permit) = connections.clone().try_acquire_owned() else {
                warn!("Too many connections to the control socket, rejected");
                continue;
            };
            let engine_clone = engine.clone();
            let bridge_clone = bridge.clone();
            tokio::spawn(async move {
                let _permit = permit;
                Self::serve_socket_connection(engine_clone, bridge_clone, stream).await;
            });
        }

        let _ = fs::remove_file(socket_path);
    }

    async fn serve_socket_connection(
        engine: Arc<AudioEngine>,
        bridge: Arc<dyn PlaybackHostBridge>,
        stream: tokio::net::UnixStream,
    ) {
        let (read_half, mut write_half) = stream.into_split();
        let mut reader = TokioBufReader::new(read_half);
        let mut line = String::new();
        loop {
            line.clear();
            match (&mut reader)
                .take(MAX_COMMAND_LEN + 1)
                .read_line(&mut line)
                .await
            {
                Ok(0) | Err(_) => break,
                Ok(_) if line.len() as u64 > MAX_COMMAND_LEN => {
                    let _ = write_half.write_all(b"ERR: COMMAND_TOO_LONG\n").await;
                    break;
                }
                Ok(_) => {}
            }
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            debug!("Received command from socket: '{trimmed}'");
            let engine = engine.clone();
            let bridge = bridge.clone();
            let cmd = trimmed.to_string();
            let response = tokio::task::spawn_blocking(move || {
                execute_command_with_bridge(&engine, bridge.as_ref(), &cmd)
            })
            .await
            .unwrap_or("ERR");
            if write_half
                .write_all(format!("{response}\n").as_bytes())
                .await
                .is_err()
            {
                break;
            }
        }
    }

    pub(super) fn stop(&self) {
        if !self.running.swap(false, Ordering::Relaxed) {
            return;
        }
        self.shutdown.notify_one();
        let _ = fs::OpenOptions::new()
            .write(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(&self.fifo_path);
        let _ = fs::remove_file(&self.fifo_path);
        let _ = fs::remove_file(&self.socket_path);
    }
}

impl Drop for ControlIpcServerImpl {
    fn drop(&mut self) {
        self.stop();
    }
}

fn is_own_private_fifo(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    meta.file_type().is_fifo() && Some(meta.uid()) == current_uid() && meta.mode() & 0o077 == 0
}
