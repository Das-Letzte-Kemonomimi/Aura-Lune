//! Linux: Waybar JSON export, control FIFO and Unix domain socket in the private runtime directory.

use super::{
    WAYBAR_STATUS_FILE, WaybarStatus, control_fifo_path, execute_command, waybar_status_changed,
    waybar_status_path,
};
use crate::bridge::PlaybackHostBridge;
use audio_engine::AudioEngine;
use audio_engine::private_dir::{current_uid, ensure_private_dir, fallback_base_dir};
use audio_engine::sync::LockExt;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::fs::{FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt};
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::{Notify, Semaphore};
use tracing::{debug, error, info, warn};

/// Name of the control Unix socket in the runtime directory.
const CONTROL_SOCKET_FILE: &str = "auralune.sock";
/// Maximum length of one command (bytes). Longer lines close the connection.
const MAX_COMMAND_LEN: u64 = 256;
/// Maximum number of simultaneous connections to the control socket.
const MAX_SOCKET_CONNECTIONS: usize = 8;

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

/// Creates the runtime directory if needed and checks that it is private.
fn ensure_runtime_dir() -> io::Result<PathBuf> {
    let dir = fallback_base_dir();
    ensure_private_dir(&dir)?;
    Ok(dir)
}

/// Writes the status file atomically when something changed.
pub fn write_waybar_status(status: &WaybarStatus) -> io::Result<()> {
    let mut file = WAYBAR_FILE.lock_safe();
    if file.closed || !waybar_status_changed(file.last_written.as_ref(), status) {
        return Ok(());
    }
    let dir = ensure_runtime_dir()?;
    write_waybar_status_to_path(status, dir.join(WAYBAR_STATUS_FILE))?;
    file.last_written = Some(status.clone());
    Ok(())
}

/// Writes the status JSON to `target_path`, which changes in one step.
pub fn write_waybar_status_to_path(
    status: &WaybarStatus,
    target_path: impl AsRef<Path>,
) -> io::Result<()> {
    let target_path = target_path.as_ref();
    let json_data = serde_json::to_string_pretty(status)?;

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

/// Removes the status file when the app closes.
pub fn cleanup_waybar_status() {
    let mut file = WAYBAR_FILE.lock_safe();
    file.last_written = None;
    file.closed = true;
    match fs::remove_file(waybar_status_path()) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => {
            error!("Failed to remove the Waybar status file: {e}");
        }
        _ => {}
    }
}

/// Listens for commands from the shell and desktop bars, until it is dropped.
pub struct ControlIpcServer(Arc<Listener>);

/// What the FIFO thread and the socket tasks share.
struct Listener {
    engine: Arc<AudioEngine>,
    bridge: Arc<dyn PlaybackHostBridge>,
    running: AtomicBool,
    shutdown: Notify,
    fifo_path: PathBuf,
    socket_path: PathBuf,
}

impl ControlIpcServer {
    /// Commands go through the host coordinator `bridge`.
    pub fn with_bridge(engine: Arc<AudioEngine>, bridge: Arc<dyn PlaybackHostBridge>) -> Self {
        Self(Arc::new(Listener {
            engine,
            bridge,
            running: AtomicBool::new(true),
            shutdown: Notify::new(),
            fifo_path: control_fifo_path(),
            socket_path: fallback_base_dir().join(CONTROL_SOCKET_FILE),
        }))
    }

    /// Starts listening on the FIFO and the socket.
    pub fn start(&self, rt: &tokio::runtime::Runtime) {
        if let Err(e) = ensure_runtime_dir() {
            warn!("Private IPC directory unavailable ({e}), skipping control IPC");
            return;
        }

        // The FIFO has its own blocking thread: opening one blocks until a writer appears.
        let listener = Arc::clone(&self.0);
        if let Err(e) = std::thread::Builder::new()
            .name("auralune-fifo-ipc".into())
            .spawn(move || listener.run_fifo())
        {
            error!("Failed to spawn the IPC FIFO listener thread: {e}");
        }
        rt.spawn(Arc::clone(&self.0).run_socket());

        info!(
            "Control IPC initialised: FIFO={} and Socket={}",
            self.0.fifo_path.display(),
            self.0.socket_path.display()
        );
    }

    /// Stops listening and removes the IPC files.
    pub fn stop(&self) {
        let listener = &self.0;
        if !listener.running.swap(false, Ordering::Relaxed) {
            return;
        }
        listener.shutdown.notify_one();
        // Wakes the FIFO thread, which waits for a writer.
        let _ = fs::OpenOptions::new()
            .write(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(&listener.fifo_path);
        let _ = fs::remove_file(&listener.fifo_path);
        let _ = fs::remove_file(&listener.socket_path);
    }
}

impl Drop for ControlIpcServer {
    fn drop(&mut self) {
        self.stop();
    }
}

impl Listener {
    fn is_running(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }

    fn execute(&self, command: &str) -> &'static str {
        execute_command(&self.engine, self.bridge.as_ref(), command)
    }

    fn run_fifo(&self) {
        let path = &self.fifo_path;
        if let Err(problem) = create_private_fifo(path) {
            warn!("IPC FIFO {} unavailable: {problem}", path.display());
            return;
        }
        info!("FIFO ready to receive commands: {}", path.display());

        while self.is_running() {
            match fs::File::open(path) {
                Ok(fifo) => self.read_fifo(BufReader::new(fifo)),
                Err(e) if self.is_running() => {
                    debug!("Failed to open the FIFO: {e}");
                    std::thread::sleep(Duration::from_millis(500));
                }
                Err(_) => {}
            }
        }

        let _ = fs::remove_file(path);
    }

    /// Runs the commands of one writer, until it closes the FIFO.
    fn read_fifo(&self, mut reader: BufReader<fs::File>) {
        let mut line = String::new();
        while self.is_running() {
            line.clear();
            match Read::take(&mut reader, MAX_COMMAND_LEN + 1).read_line(&mut line) {
                Ok(0) | Err(_) => return,
                Ok(length) if length as u64 > MAX_COMMAND_LEN => {
                    warn!("FIFO command too long, rejected");
                    return;
                }
                Ok(_) => {}
            }
            let command = line.trim();
            if !command.is_empty() {
                debug!("Received command from FIFO: '{command}'");
                self.execute(command);
            }
        }
    }

    async fn run_socket(self: Arc<Self>) {
        let path = &self.socket_path;
        let _ = fs::remove_file(path);

        let listener = match UnixListener::bind(path) {
            Ok(listener) => listener,
            Err(e) => {
                warn!("Failed to bind socket {}: {e}", path.display());
                return;
            }
        };
        if let Err(e) = fs::set_permissions(path, fs::Permissions::from_mode(0o600)) {
            warn!(
                "Failed to restrict the permissions of socket {}: {e}",
                path.display()
            );
        }
        info!("Unix socket ready to receive commands: {}", path.display());

        let connections = Arc::new(Semaphore::new(MAX_SOCKET_CONNECTIONS));
        while self.is_running() {
            let accepted = tokio::select! {
                accepted = listener.accept() => accepted,
                () = self.shutdown.notified() => break,
            };
            let stream = match accepted {
                Ok((stream, _)) => stream,
                Err(e) => {
                    debug!("accept error on the IPC socket: {e}");
                    continue;
                }
            };
            let Ok(permit) = Arc::clone(&connections).try_acquire_owned() else {
                warn!("Too many connections to the control socket, rejected");
                continue;
            };
            let listener = Arc::clone(&self);
            tokio::spawn(async move {
                let _permit = permit;
                listener.serve(stream).await;
            });
        }

        let _ = fs::remove_file(path);
    }

    /// Answers the commands of one client, until it leaves or sends too long a line.
    async fn serve(self: Arc<Self>, stream: UnixStream) {
        let (read_half, mut writer) = stream.into_split();
        let mut reader = tokio::io::BufReader::new(read_half);
        let mut line = String::new();
        loop {
            line.clear();
            let mut limited = AsyncReadExt::take(&mut reader, MAX_COMMAND_LEN + 1);
            match limited.read_line(&mut line).await {
                Ok(0) | Err(_) => return,
                Ok(length) if length as u64 > MAX_COMMAND_LEN => {
                    let _ = writer.write_all(b"ERR: COMMAND_TOO_LONG\n").await;
                    return;
                }
                Ok(_) => {}
            }
            let command = line.trim().to_string();
            if command.is_empty() {
                continue;
            }
            debug!("Received command from socket: '{command}'");
            let listener = Arc::clone(&self);
            let response = tokio::task::spawn_blocking(move || listener.execute(&command))
                .await
                .unwrap_or("ERR");
            let answer = format!("{response}\n");
            if writer.write_all(answer.as_bytes()).await.is_err() {
                return;
            }
        }
    }
}

fn create_private_fifo(path: &Path) -> io::Result<()> {
    let _ = fs::remove_file(path);
    let status = Command::new("mkfifo")
        .args(["-m", "600", "--"])
        .arg(path)
        .status()
        .map_err(|e| io::Error::other(format!("failed to run mkfifo: {e}")))?;
    if !status.success() {
        return Err(io::Error::other(format!("mkfifo ended with {status}")));
    }
    if !is_own_private_fifo(path) {
        return Err(io::Error::other(
            "it is not a private FIFO of the current user",
        ));
    }
    Ok(())
}

fn is_own_private_fifo(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    meta.file_type().is_fifo() && Some(meta.uid()) == current_uid() && meta.mode() & 0o077 == 0
}
