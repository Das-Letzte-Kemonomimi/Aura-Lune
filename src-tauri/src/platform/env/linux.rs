//! Linux/AppImage-specific environment variables, WebKit2GTK setup, and process spawning.

use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use super::StartupEnv;

pub const YTDLP_BIN_NAME: &str = "yt-dlp";
pub const DENO_BIN_NAME: &str = "deno";
pub const NODE_BIN_NAMES: &[&str] = &["node", "nodejs"];
/// Executable file extension on this OS (`""` on Unix, `".exe"` on Windows).
pub const EXECUTABLE_EXT: &str = "";

/// Whether the app runs inside a Flatpak sandbox. There, some of the app's usual jobs belong to
/// Flatpak (updates, the desktop entry and icons, GStreamer paths) or are out of reach (the host's
/// browser profiles). See `packaging/flatpak/README.md`.
pub fn is_flatpak() -> bool {
    // Flatpak puts this file into every sandbox.
    static FLATPAK: OnceLock<bool> = OnceLock::new();
    *FLATPAK.get_or_init(|| Path::new("/.flatpak-info").is_file())
}

pub fn is_executable_file(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.is_file()
        && path
            .metadata()
            .is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
}

pub fn find_executable_in_dir(dir: &Path, name: &str) -> Option<PathBuf> {
    let candidate = dir.join(name);
    is_executable_file(&candidate).then_some(candidate)
}

/// Returns host `PATH` with any mounted `APPDIR` entries removed.
pub fn host_path_without_appdir() -> Option<OsString> {
    let path = std::env::var_os("PATH")?;
    let Some(appdir) = std::env::var_os("APPDIR").filter(|dir| !dir.is_empty()) else {
        return Some(path);
    };
    let kept = std::env::split_paths(&path).filter(|entry| !entry.starts_with(&appdir));
    std::env::join_paths(kept).ok()
}

const APPIMAGE_PATH_LIST_VARS: &[&str] = &[
    "LD_LIBRARY_PATH",
    "XDG_DATA_DIRS",
    "GI_TYPELIB_PATH",
    "GTK_PATH",
    "GST_PLUGIN_SYSTEM_PATH_1_0",
    "GST_PLUGIN_SYSTEM_PATH",
    "GST_PLUGIN_PATH_1_0",
    "GST_PLUGIN_PATH",
];

const APPIMAGE_SINGLE_PATH_VARS: &[&str] = &[
    "GTK_DATA_PREFIX",
    "GTK_EXE_PREFIX",
    "GTK_IM_MODULE_FILE",
    "GDK_PIXBUF_MODULE_FILE",
    "GIO_MODULE_DIR",
    "GSETTINGS_SCHEMA_DIR",
    "GST_PLUGIN_SCANNER_1_0",
    "GST_PLUGIN_SCANNER",
    "GST_PTP_HELPER_1_0",
    "GTK_THEME",
];

const APPIMAGE_RUNTIME_VARS: &[&str] = &[
    "APPDIR",
    "APPIMAGE",
    "ARGV0",
    "OWD",
    "GST_REGISTRY_REUSE_PLUGIN_SCANNER",
];

/// Returns the bundled AppImage GStreamer plugin directory when `APPDIR` provides one.
pub fn bundled_gst_plugins_dir(appdir: Option<&OsStr>) -> Option<PathBuf> {
    let dir = appdir.filter(|s| !s.is_empty())?;
    let plugins = Path::new(dir).join("usr/lib/gstreamer-1.0");
    plugins.is_dir().then_some(plugins)
}

/// Returns the bundled `gst-plugin-scanner` path inside `APPDIR`, if present.
pub fn bundled_gst_scanner(appdir: Option<&OsStr>) -> Option<PathBuf> {
    let dir = appdir.filter(|s| !s.is_empty())?;
    let base = Path::new(dir);
    [
        base.join("usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner"),
        base.join("usr/lib/gstreamer-1.0/gst-plugin-scanner"),
    ]
    .into_iter()
    .find(|p| p.is_file())
}

const REGISTRY_FILE: &str = "gst-registry-appimage.bin";

/// Returns an isolated GStreamer registry path for AppImage launches so the AppImage's bundled
/// GStreamer never reads from or poisons the host's `~/.cache/gstreamer-1.0/registry.*.bin`.
pub fn appimage_gst_registry_path(xdg_cache_home: Option<&OsStr>, home: Option<&OsStr>) -> PathBuf {
    let set = |dir: Option<&OsStr>| dir.filter(|dir| !dir.is_empty()).map(PathBuf::from);
    let base = set(xdg_cache_home)
        .or_else(|| Some(set(home)?.join(".cache")))
        .unwrap_or_else(std::env::temp_dir);
    base.join("auralune").join(REGISTRY_FILE)
}

/// Computes `(vars_to_set, vars_to_remove)` so external host binaries (`zenity`, `xdg-open`,
/// `yt-dlp`, etc.) do not load bundled AppImage shared libraries via `LD_LIBRARY_PATH` or GTK env.
pub fn sanitize_host_env_from_iter<I, K, V>(
    vars: I,
    appdir: Option<&OsStr>,
) -> (Vec<(&'static str, OsString)>, Vec<&'static str>)
where
    I: IntoIterator<Item = (K, V)>,
    K: AsRef<OsStr>,
    V: AsRef<OsStr>,
{
    let Some(appdir) = appdir.filter(|dir| !dir.is_empty()) else {
        return (Vec::new(), Vec::new());
    };
    let current: HashMap<OsString, OsString> = vars
        .into_iter()
        .map(|(name, value)| (name.as_ref().to_owned(), value.as_ref().to_owned()))
        .collect();
    let value_of = |name: &str| current.get(OsStr::new(name));

    let mut to_set = Vec::new();
    let mut to_remove = Vec::new();
    for &name in APPIMAGE_PATH_LIST_VARS {
        let Some(value) = value_of(name) else {
            continue;
        };
        let (bundled, kept): (Vec<PathBuf>, Vec<PathBuf>) =
            std::env::split_paths(value).partition(|entry| entry.starts_with(appdir));
        if bundled.is_empty() {
            continue;
        }
        match std::env::join_paths(&kept) {
            Ok(joined) if !kept.is_empty() => to_set.push((name, joined)),
            _ => to_remove.push(name),
        }
    }
    let is_bundled = |name: &&str| {
        value_of(name)
            .is_some_and(|value| *name == "GTK_THEME" || Path::new(value).starts_with(appdir))
    };
    to_remove.extend(APPIMAGE_SINGLE_PATH_VARS.iter().copied().filter(is_bundled));
    let is_set = |name: &&str| value_of(name).is_some();
    to_remove.extend(APPIMAGE_RUNTIME_VARS.iter().copied().filter(is_set));
    let is_own_registry =
        |name: &&str| value_of(name).is_some_and(|path| Path::new(path).ends_with(REGISTRY_FILE));
    to_remove.extend(
        ["GST_REGISTRY_1_0", "GST_REGISTRY"]
            .into_iter()
            .filter(is_own_registry),
    );
    (to_set, to_remove)
}

/// Builds a `std::process::Command` for a host binary, without the libraries and the GTK and
/// GStreamer overrides of the AppImage.
pub fn host_command(program: impl AsRef<OsStr>) -> std::process::Command {
    let appdir = std::env::var_os("APPDIR");
    let (to_set, to_remove) = sanitize_host_env_from_iter(std::env::vars_os(), appdir.as_deref());
    let mut cmd = std::process::Command::new(program);
    cmd.envs(to_set);
    for name in to_remove {
        cmd.env_remove(name);
    }
    cmd
}

/// Starts a program nobody waits for. A thread collects its exit status, so it does not stay a
/// zombie.
pub fn spawn_and_reap(cmd: &mut std::process::Command) -> std::io::Result<()> {
    let mut child = cmd.spawn()?;
    let _ = std::thread::Builder::new()
        .name("auralune-child-reaper".into())
        .spawn(move || child.wait());
    Ok(())
}

/// Niceness for background child processes: well below playback and the UI, still above batch jobs.
const BACKGROUND_NICE: libc::c_int = 10;
/// `ioprio_set` target kind for one process (`IOPRIO_WHO_PROCESS` in `linux/ioprio.h`).
const IOPRIO_WHO_PROCESS: libc::c_int = 1;
/// Idle I/O scheduling class (`IOPRIO_CLASS_IDLE << IOPRIO_CLASS_SHIFT`): disk access only when
/// nothing else needs the disk.
const IOPRIO_IDLE: libc::c_int = 3 << 13;

/// Starts `cmd`'s child at background priority for non-interactive work.
pub fn lower_child_priority(cmd: &mut tokio::process::Command) {
    // SAFETY: the hook runs in the forked child before `exec`. It only makes the async-signal-safe
    // `setpriority` and raw `ioprio_set` calls, allocates nothing, takes no locks and ignores
    // their results.
    unsafe {
        cmd.pre_exec(|| {
            libc::setpriority(libc::PRIO_PROCESS, 0, BACKGROUND_NICE);
            libc::syscall(libc::SYS_ioprio_set, IOPRIO_WHO_PROCESS, 0, IOPRIO_IDLE);
            Ok(())
        });
    }
}

/// Lowers the calling worker thread priority so audio decoding/playback threads win.
pub fn lower_current_thread_priority() {
    // SAFETY: setpriority takes no pointers; on Linux, id 0 means the calling thread.
    unsafe {
        libc::setpriority(libc::PRIO_PROCESS, 0, 19);
    }
}

/// Marks a newly installed binary as executable on OSes with POSIX mode bits.
pub async fn mark_executable(
    path: &Path,
    label: &str,
) -> Result<(), crate::commands::error::CommandError> {
    use std::os::unix::fs::PermissionsExt;
    tokio::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755))
        .await
        .map_err(|e| {
            crate::commands::error::CommandError::from(e)
                .context(format!("Failed to make {label} executable"))
        })
}

pub async fn replace_executable_file(
    staged: &Path,
    target: &Path,
    label: &str,
) -> Result<(), crate::commands::error::CommandError> {
    tokio::fs::rename(staged, target).await.map_err(|e| {
        crate::commands::error::CommandError::from(e).context(format!("Failed to install {label}"))
    })
}

/// Returns the native window handle integer when the OS media controls require one (Windows SMTC).
pub fn main_window_raw_handle(_app: &tauri::App) -> Option<isize> {
    None
}

/// Allocations of at least this many bytes get their own mapping, returned to the system on free.
#[cfg(target_env = "gnu")]
const MMAP_THRESHOLD_BYTES: libc::c_int = 1024 * 1024;

/// Left alone, glibc raises that threshold once large blocks are freed, so decoded images end up in
/// per-thread arenas that rarely shrink. Setting it explicitly keeps it where it is.
fn return_large_allocations_to_the_system() {
    #[cfg(target_env = "gnu")]
    // SAFETY: `mallopt` only changes an allocator tunable and takes no pointers.
    unsafe {
        libc::mallopt(libc::M_MMAP_THRESHOLD, MMAP_THRESHOLD_BYTES);
    }
}

/// Bundled AppImage plugins match the bundled libgstreamer/libglib ABI.
fn use_bundled_gstreamer(env: &StartupEnv, plugins: &Path, scanner: Option<PathBuf>) {
    env.set("GST_PLUGIN_SYSTEM_PATH_1_0", plugins);
    env.set("GST_PLUGIN_PATH_1_0", plugins);
    env.remove("GST_PLUGIN_SYSTEM_PATH");
    env.remove("GST_PLUGIN_PATH");
    for name in ["GST_PLUGIN_SCANNER_1_0", "GST_PLUGIN_SCANNER"] {
        match &scanner {
            Some(scanner) => env.set(name, scanner),
            None => env.remove(name),
        }
    }
}

/// Fixes missing GStreamer plugins when running outside a self-contained GStreamer AppImage.
fn find_host_gstreamer(env: &StartupEnv) {
    let plugin_dirs: Vec<&str> = [
        "/usr/lib/gstreamer-1.0",
        "/usr/lib64/gstreamer-1.0",
        "/usr/lib/x86_64-linux-gnu/gstreamer-1.0",
        "/usr/local/lib/gstreamer-1.0",
    ]
    .into_iter()
    .filter(|dir| Path::new(dir).is_dir())
    .collect();
    if !plugin_dirs.is_empty() {
        let joined = plugin_dirs.join(":");
        for var in [
            "GST_PLUGIN_SYSTEM_PATH_1_0",
            "GST_PLUGIN_PATH_1_0",
            "GST_PLUGIN_PATH",
        ] {
            match std::env::var(var) {
                Ok(current) if current.contains("/gstreamer-1.0") => {}
                Ok(current) if !current.is_empty() => env.set(var, format!("{current}:{joined}")),
                _ => env.set(var, &joined),
            }
        }
    }
    set_to_first_existing(
        env,
        "GST_PLUGIN_SCANNER",
        &[
            "/usr/lib/gstreamer-1.0/gst-plugin-scanner",
            "/usr/lib64/gstreamer-1.0/gst-plugin-scanner",
            "/usr/lib/x86_64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner",
            "/usr/libexec/gstreamer-1.0/gst-plugin-scanner",
        ],
    );
}

/// Leaves a variable alone that the user has set.
fn set_to_first_existing(env: &StartupEnv, var: &str, paths: &[&str]) {
    if std::env::var(var).is_err()
        && let Some(found) = paths.iter().find(|path| Path::new(path).exists())
    {
        env.set(var, found);
    }
}

pub fn init_environment(env: &StartupEnv) {
    return_large_allocations_to_the_system();

    // The desktop matches the window to its desktop entry by this name.
    glib::set_prgname(Some(if is_flatpak() {
        super::FLATPAK_APP_ID
    } else {
        "auralune"
    }));
    glib::set_application_name("Auralune");

    // The Flatpak runtime already points GStreamer and WebKit at the right places. Overriding
    // them would hide the app's own plugins in `/app` and the runtime's codec extension.
    if is_flatpak() {
        return;
    }

    let appdir = std::env::var_os("APPDIR").filter(|s| !s.is_empty());
    if appdir.is_some() {
        let reg_path = appimage_gst_registry_path(
            std::env::var_os("XDG_CACHE_HOME").as_deref(),
            std::env::var_os("HOME").as_deref(),
        );
        if let Some(parent) = reg_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        env.set("GST_REGISTRY_1_0", &reg_path);
        env.set("GST_REGISTRY", &reg_path);
    }

    if let Some(bundled) = bundled_gst_plugins_dir(appdir.as_deref()) {
        use_bundled_gstreamer(env, &bundled, bundled_gst_scanner(appdir.as_deref()));
    } else {
        find_host_gstreamer(env);
    }

    // WebKit2GTK helper processes (WebKitNetworkProcess, WebKitWebProcess)
    set_to_first_existing(
        env,
        "WEBKIT_EXEC_PATH",
        &[
            "/usr/lib/webkit2gtk-4.1",
            "/usr/lib64/webkit2gtk-4.1",
            "/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1",
            "/usr/libexec/webkit2gtk-4.1",
        ],
    );
}

/// Applies platform-specific WebView tweaks after window creation.
pub fn configure_webview(app: &tauri::App) {
    use tauri::Manager;
    let Some(main_window) = app.get_webview_window("main") else {
        return;
    };
    // GTK would fill the whole window with its theme colour in software before every frame. The web
    // page covers all of it, and on a HiDPI screen the fill takes longer than showing the page.
    match main_window.gtk_window() {
        Ok(gtk_window) => gtk::prelude::WidgetExt::set_app_paintable(&gtk_window, true),
        Err(err) => tracing::warn!("Failed to turn off the GTK window background: {err}"),
    }
    if let Err(err) = main_window.with_webview(|webview| {
        use webkit2gtk::{
            HardwareAccelerationPolicy, SecurityManagerExt, SettingsExt, WebContextExt, WebViewExt,
        };
        let wv = webview.inner();
        // wry registers custom schemes as secure only. Without CORS, a `crossOrigin` load
        // (the Recap soundtrack and its level meter, covers drawn on a canvas) is refused.
        if let Some(security) = wv.context().and_then(|ctx| ctx.security_manager()) {
            security.register_uri_scheme_as_cors_enabled(crate::media_protocol::MEDIA_SCHEME);
        }
        if let Some(settings) = wv.settings() {
            // Disable WebKitGTK's eased wheel interpolation so scrolling tracks input 1:1.
            settings.set_enable_smooth_scrolling(false);
            if std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
                // Keep accelerated compositing active across tabs without canvases/3D layers.
                settings.set_hardware_acceleration_policy(HardwareAccelerationPolicy::Always);
            }
        }
    }) {
        tracing::warn!("Failed to configure WebKitGTK settings: {err}");
    }
}

/// GTK 3.24 turns the `suspended` state of a Wayland window into a visibility event. WebKitGTK
/// ignores it on GTK 3, so the page cannot tell by itself (`document.hidden` stays false).
pub fn watch_window_obscured(window: &tauri::WebviewWindow, on_change: impl Fn(bool) + 'static) {
    use gtk::prelude::{ObjectExt, ToValue, WidgetExtManual};

    let gtk_window = match window.gtk_window() {
        Ok(gtk_window) => gtk_window,
        Err(err) => {
            tracing::warn!("Failed to follow the visibility of the window: {err}");
            return;
        }
    };
    gtk_window.add_events(gtk::gdk::EventMask::VISIBILITY_NOTIFY_MASK);
    gtk_window.connect_local("visibility-notify-event", false, move |values| {
        let event = values
            .get(1)
            .and_then(|value| value.get::<gtk::gdk::Event>().ok())
            .and_then(|event| event.downcast::<gtk::gdk::EventVisibility>().ok());
        if let Some(event) = event {
            on_change(event.state() == gtk::gdk::VisibilityState::FullyObscured);
        }
        // GTK goes on with its own handling
        Some(false.to_value())
    });
}
