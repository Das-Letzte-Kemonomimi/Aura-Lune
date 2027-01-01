//! Process environment, WebView configuration, host subprocess spawning, and managed tool lookup.

use audio_engine::sync::RwLockExt;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};

#[cfg_attr(target_os = "windows", path = "windows.rs")]
#[cfg_attr(not(target_os = "windows"), path = "linux.rs")]
mod imp;
pub use imp::{
    EXECUTABLE_EXT, configure_webview, host_command, host_path_without_appdir, is_executable_file,
    is_flatpak, lower_child_priority, lower_current_thread_priority, main_window_raw_handle,
    mark_executable, replace_executable_file, watch_window_obscured,
};
#[cfg(target_os = "linux")]
pub use imp::{
    appimage_gst_registry_path, bundled_gst_plugins_dir, bundled_gst_scanner,
    sanitize_host_env_from_iter, spawn_and_reap,
};

/// Flatpak application ID, as in `packaging/flatpak/com.auralune.player.yml`.
pub const FLATPAK_APP_ID: &str = "com.auralune.player";

static APP_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();
static YTDLP_LAUNCH: RwLock<Option<YtDlpLaunch>> = RwLock::new(None);

/// JavaScript runtimes yt-dlp can use to solve YouTube challenges, in yt-dlp's priority order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JsRuntimeKind {
    Deno,
    Node,
}

impl JsRuntimeKind {
    /// Name used by yt-dlp's `--js-runtimes NAME[:PATH]`.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Deno => "deno",
            Self::Node => "node",
        }
    }
}

/// How to start yt-dlp: the chosen executable and the JS runtime passed to it explicitly.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct YtDlpLaunch {
    pub executable: Option<PathBuf>,
    pub js_runtime: Option<(JsRuntimeKind, PathBuf)>,
    /// Version of `executable` from `--version`; `None` when not probed (yet) or unreadable.
    pub version: Option<String>,
}

/// Records Tauri's resolved app data directory once during app startup.
pub fn set_app_data_dir(dir: PathBuf) {
    let _ = APP_DATA_DIR.set(dir);
}

/// Returns the app data directory recorded at startup, if any.
pub fn app_data_dir() -> Option<&'static Path> {
    APP_DATA_DIR.get().map(PathBuf::as_path)
}

/// Returns the user-writable directory holding app-managed tools (`yt-dlp`, `deno`).
pub fn managed_tools_dir_in(data_dir: &Path) -> PathBuf {
    data_dir.join("bin")
}

/// Returns the user-writable managed `yt-dlp` binary path inside `data_dir`.
pub fn managed_ytdlp_path_in(data_dir: &Path) -> PathBuf {
    managed_tools_dir_in(data_dir).join(imp::YTDLP_BIN_NAME)
}

/// Returns the user-writable managed `deno` binary path inside `data_dir`.
pub fn managed_deno_path_in(data_dir: &Path) -> PathBuf {
    managed_tools_dir_in(data_dir).join(imp::DENO_BIN_NAME)
}

/// Stores the launch configuration chosen by the tools manager after probing versions.
pub fn set_ytdlp_launch(launch: YtDlpLaunch) {
    *YTDLP_LAUNCH.write_safe() = Some(launch);
}

/// Returns the current yt-dlp launch configuration (the probed one, or a quick presence-based guess).
pub fn current_ytdlp_launch() -> YtDlpLaunch {
    let known = YTDLP_LAUNCH.read_safe().clone();
    if let Some(launch) = known {
        return launch;
    }
    quick_ytdlp_launch(app_data_dir(), host_path_without_appdir().as_deref())
}

/// Presence-only launch resolution (no version probes): managed copies first, then the host `PATH`.
pub fn quick_ytdlp_launch(data_dir: Option<&Path>, path_var: Option<&OsStr>) -> YtDlpLaunch {
    let on_path = |names| find_executable_path_in_path(path_var, names).map(|(_, path)| path);
    let managed = |path_in: fn(&Path) -> PathBuf| {
        data_dir
            .map(path_in)
            .filter(|path| is_executable_file(path))
    };
    let executable = managed(managed_ytdlp_path_in).or_else(|| on_path(&[imp::YTDLP_BIN_NAME]));
    let deno = managed(managed_deno_path_in).or_else(|| on_path(&[imp::DENO_BIN_NAME]));
    let js_runtime = deno
        .map(|path| (JsRuntimeKind::Deno, path))
        .or_else(|| Some((JsRuntimeKind::Node, on_path(imp::NODE_BIN_NAMES)?)));
    YtDlpLaunch {
        executable,
        js_runtime,
        version: None,
    }
}

/// Global yt-dlp options for a launch: the JS runtime is always named explicitly, because yt-dlp
/// enables only Deno by default and ignores node unless the defaults are cleared first.
/// A yt-dlp that predates the options (see `YTDLP_MIN_VERSION`) gets none, since it would reject them.
pub fn ytdlp_launch_args(launch: &YtDlpLaunch) -> Vec<OsString> {
    let Some((kind, path)) = launch.js_runtime.as_ref() else {
        return Vec::new();
    };
    if !crate::commands::tools::versions::ytdlp_supports_js_runtimes(launch.version.as_deref()) {
        return Vec::new();
    }
    let mut runtime = OsString::from(format!("{}:", kind.as_str()));
    runtime.push(path.as_os_str());
    vec![
        OsString::from("--no-js-runtimes"),
        OsString::from("--js-runtimes"),
        runtime,
    ]
}

/// Resolves the first executable matching any name in `names` within a `PATH`-formatted string.
pub fn find_executable_path_in_path(
    path_var: Option<&OsStr>,
    names: &[&str],
) -> Option<(String, PathBuf)> {
    let raw_path = path_var?;
    std::env::split_paths(raw_path)
        .filter(|dir| !dir.as_os_str().is_empty())
        .find_map(|dir| {
            names.iter().find_map(|name| {
                let found = imp::find_executable_in_dir(&dir, name)?;
                Some(((*name).to_string(), found))
            })
        })
}

/// Returns whether an app-managed or system `yt-dlp` executable is available.
pub fn is_ytdlp_available() -> bool {
    current_ytdlp_launch()
        .executable
        .is_some_and(|p| is_executable_file(&p))
}

/// Builds a `tokio::process::Command` configured for running a host binary cleanly.
pub fn host_tokio_command(program: impl AsRef<OsStr>) -> tokio::process::Command {
    host_command(program).into()
}

/// Builds a host-sanitized `tokio::process::Command` for the managed (or system) `yt-dlp`, with the
/// chosen JS runtime already passed. A missing binary falls back to the bare name, so spawning
/// fails with `NotFound` and callers report the tool as missing.
pub fn ytdlp_tokio_command() -> tokio::process::Command {
    let launch = current_ytdlp_launch();
    let program = launch.executable.as_deref();
    let mut cmd = host_tokio_command(program.unwrap_or(Path::new(imp::YTDLP_BIN_NAME)));
    cmd.args(ytdlp_launch_args(&launch));
    cmd
}

/// Initialises the process environment (allocator, GStreamer paths, glib names).
///
/// # Safety
///
/// Must run before the process starts a second thread: it edits the environment, which other
/// threads may be reading.
pub unsafe fn init_environment() {
    // SAFETY: the caller guarantees that this is the only thread.
    let env = unsafe { StartupEnv::new() };
    imp::init_environment(&env);
}

/// Permission to change the process environment. It exists only inside [`init_environment`], so
/// a later edit, when other threads run, does not compile without a new `unsafe` block.
struct StartupEnv(());

#[expect(
    clippy::unused_self,
    reason = "the receiver proves that no other thread runs"
)]
impl StartupEnv {
    /// # Safety
    ///
    /// No other thread may exist while the value is in use.
    unsafe fn new() -> Self {
        Self(())
    }

    fn set(&self, name: &str, value: impl AsRef<OsStr>) {
        // SAFETY: `new` requires that no other thread reads the environment meanwhile.
        unsafe { std::env::set_var(name, value) };
    }

    fn remove(&self, name: &str) {
        // SAFETY: as in `set`.
        unsafe { std::env::remove_var(name) };
    }
}
