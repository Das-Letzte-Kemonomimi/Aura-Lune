//! Windows environment setup (bundled GStreamer `PATH`/plugins, `CREATE_NO_WINDOW`, `PATHEXT`).

use std::ffi::{OsStr, OsString};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};

use super::StartupEnv;

pub const YTDLP_BIN_NAME: &str = "yt-dlp.exe";
pub const DENO_BIN_NAME: &str = "deno.exe";
pub const NODE_BIN_NAMES: &[&str] = &["node.exe"];
/// Executable file extension on this OS (`""` on Unix, `".exe"` on Windows).
pub const EXECUTABLE_EXT: &str = ".exe";

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;

/// Whether the app runs inside a Flatpak sandbox. There, some of the app's usual jobs belong to
/// Flatpak (updates, the desktop entry and icons, GStreamer paths) or are out of reach (the host's
/// browser profiles). See `packaging/flatpak/README.md`.
pub fn is_flatpak() -> bool {
    false
}

pub fn is_executable_file(path: &Path) -> bool {
    path.is_file()
}

pub fn find_executable_in_dir(dir: &Path, name: &str) -> Option<PathBuf> {
    let direct = dir.join(name);
    if direct.is_file() {
        return Some(direct);
    }
    if Path::new(name).extension().is_some() {
        return None;
    }
    let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".EXE;.CMD;.BAT".to_string());
    for ext in pathext.split(';').filter(|e| !e.trim().is_empty()) {
        let candidate = dir.join(format!("{name}{}", ext.trim().to_ascii_lowercase()));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// The host's `PATH`. There is no bundle to take out of it on Windows.
pub fn host_path_without_appdir() -> Option<OsString> {
    std::env::var_os("PATH")
}

/// Builds a `std::process::Command` configured for running a host binary cleanly.
pub fn host_command(program: impl AsRef<OsStr>) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Starts `cmd`'s child at background priority for non-interactive work.
pub fn lower_child_priority(cmd: &mut tokio::process::Command) {
    cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
}

/// Lowers the calling worker thread priority so audio decoding/playback threads win.
pub fn lower_current_thread_priority() {
    use windows::Win32::System::Threading::{
        GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_BELOW_NORMAL,
    };
    // SAFETY: Sets scheduling priority on the calling thread only.
    unsafe {
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    }
}

/// Marks a newly installed binary as executable on OSes with POSIX mode bits.
pub async fn mark_executable(
    _path: &Path,
    _label: &str,
) -> Result<(), crate::commands::error::CommandError> {
    Ok(())
}

/// Moves `staged` to `target`. An older file there is moved aside first, and back when that fails.
async fn swap_in(staged: &Path, target: &Path, backup: &Path) -> std::io::Result<()> {
    let replaces = target.exists();
    if replaces {
        tokio::fs::rename(target, backup).await?;
    }
    let moved = tokio::fs::rename(staged, target).await;
    if replaces {
        let _ = match moved {
            Ok(()) => tokio::fs::remove_file(backup).await,
            Err(_) => tokio::fs::rename(backup, target).await,
        };
    }
    moved
}

/// Replaces `target` on Windows, tolerating brief sharing violations (e.g. AV scan or exiting tool)
/// and falling back to moving the running executable aside to `.old` before renaming `staged`.
pub async fn replace_executable_file(
    staged: &Path,
    target: &Path,
    label: &str,
) -> Result<(), crate::commands::error::CommandError> {
    use crate::commands::error::CommandError;
    use std::time::Duration;

    const MAX_ATTEMPTS: usize = 5;
    let backup = target.with_extension("exe.old");
    let _ = tokio::fs::remove_file(&backup).await;

    let mut last_err = None;
    for attempt in 0..MAX_ATTEMPTS {
        match swap_in(staged, target, &backup).await {
            Ok(()) => return Ok(()),
            Err(e) => last_err = Some(e),
        }
        if attempt + 1 < MAX_ATTEMPTS {
            tokio::time::sleep(Duration::from_millis(150 * (attempt as u64 + 1))).await;
        }
    }

    let err = last_err.unwrap_or_else(|| {
        std::io::Error::other(format!(
            "Could not replace {label} because the file is in use"
        ))
    });
    Err(CommandError::from(err).context(format!(
        "Failed to install {label} (close any running {label} process and retry)"
    )))
}

/// Returns the native window handle integer when the OS media controls require one (Windows SMTC).
pub fn main_window_raw_handle(app: &tauri::App) -> Option<isize> {
    use tauri::Manager;
    app.get_webview_window("main")
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as isize)
}

fn prepend_to_path(env: &StartupEnv, entry: &Path) {
    let mut entries = vec![entry.to_path_buf()];
    if let Some(current) = std::env::var_os("PATH") {
        entries.extend(std::env::split_paths(&current).filter(|p| p != entry));
    }
    if let Ok(joined) = std::env::join_paths(entries) {
        env.set("PATH", joined);
    }
}

pub fn init_environment(env: &StartupEnv) {
    glib::set_prgname(Some("auralune"));
    glib::set_application_name("Auralune");

    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf));

    let bundled_root = exe_dir.as_deref().and_then(|dir| {
        [
            dir.join("gstreamer"),
            dir.join("resources").join("gstreamer"),
        ]
        .into_iter()
        .find(|p| p.is_dir())
    });

    if let Some(gst_root) = bundled_root {
        let bin_dir = gst_root.join("bin");
        if bin_dir.is_dir() {
            prepend_to_path(env, &bin_dir);
        }
        if let Some(dir) = exe_dir.as_deref() {
            prepend_to_path(env, dir);
        }
        let plugin_dir = gst_root.join("lib").join("gstreamer-1.0");
        if plugin_dir.is_dir() {
            env.set("GST_PLUGIN_SYSTEM_PATH_1_0", &plugin_dir);
            env.set("GST_PLUGIN_PATH_1_0", &plugin_dir);
            env.remove("GST_PLUGIN_SYSTEM_PATH");
            env.remove("GST_PLUGIN_PATH");
        }
        let scanner = gst_root
            .join("libexec")
            .join("gstreamer-1.0")
            .join("gst-plugin-scanner.exe");
        if scanner.is_file() {
            env.set("GST_PLUGIN_SCANNER_1_0", &scanner);
        }
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
            let reg_dir = PathBuf::from(local_app_data).join("auralune");
            let _ = std::fs::create_dir_all(&reg_dir);
            let reg_path = reg_dir.join(format!("gst-registry-{}.bin", env!("CARGO_PKG_VERSION")));
            env.set("GST_REGISTRY_1_0", reg_path);
        }
        return;
    }

    // Dev machine fallback: respect official GStreamer MSVC installer env var if PATH omits bin\.
    if let Some(root) = std::env::var_os("GSTREAMER_1_0_ROOT_MSVC_X86_64").filter(|v| !v.is_empty())
    {
        let bin_dir = PathBuf::from(root).join("bin");
        if bin_dir.is_dir() {
            prepend_to_path(env, &bin_dir);
        }
    }
}

/// Applies platform-specific WebView tweaks after window creation.
pub fn configure_webview(_app: &tauri::App) {}

/// Does nothing: the system tells the page itself when its window is covered.
pub fn watch_window_obscured(_window: &tauri::WebviewWindow, _on_change: impl Fn(bool) + 'static) {}
