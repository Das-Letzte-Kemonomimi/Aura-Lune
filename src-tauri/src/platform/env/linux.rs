//! Linux/AppImage-specific environment variables, WebKit2GTK setup, and process spawning.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use super::StartupEnv;

pub(super) const YTDLP_BIN_NAME: &str = "yt-dlp";
pub(super) const DENO_BIN_NAME: &str = "deno";
pub(super) const NODE_BIN_NAMES: &[&str] = &["node", "nodejs"];
pub(super) const EXECUTABLE_EXT: &str = "";

/// Flatpak puts `/.flatpak-info` into every sandbox.
pub(super) fn is_flatpak() -> bool {
    static FLATPAK: OnceLock<bool> = OnceLock::new();
    *FLATPAK.get_or_init(|| Path::new("/.flatpak-info").is_file())
}

pub(super) fn is_executable_file(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.is_file()
        && path
            .metadata()
            .map(|m| m.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
}

pub(super) fn find_executable_in_dir(dir: &Path, name: &str) -> Option<PathBuf> {
    let candidate = dir.join(name);
    super::is_executable_file(&candidate).then_some(candidate)
}

/// Returns host `PATH` with any mounted `APPDIR` entries removed.
pub(super) fn host_path_without_appdir() -> Option<OsString> {
    let appdir = std::env::var_os("APPDIR").filter(|s| !s.is_empty());
    let raw = std::env::var_os("PATH")?;
    let Some(appdir_val) = appdir.as_deref() else {
        return Some(raw);
    };
    let appdir_path = Path::new(appdir_val);
    let kept: Vec<PathBuf> = std::env::split_paths(&raw)
        .filter(|p| !path_is_inside_appdir(p, appdir_path))
        .collect();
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

/// Returns an isolated GStreamer registry path for AppImage launches so the AppImage's bundled
/// GStreamer never reads from or poisons the host's `~/.cache/gstreamer-1.0/registry.*.bin`.
pub fn appimage_gst_registry_path(xdg_cache_home: Option<&OsStr>, home: Option<&OsStr>) -> PathBuf {
    let base = xdg_cache_home
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            home.filter(|s| !s.is_empty())
                .map(|h| Path::new(h).join(".cache"))
        })
        .unwrap_or_else(std::env::temp_dir);
    base.join("auralune").join("gst-registry-appimage.bin")
}

fn path_is_inside_appdir(path: &Path, appdir: &Path) -> bool {
    path == appdir || path.starts_with(appdir)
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
    let Some(appdir_os) = appdir.filter(|s| !s.is_empty()) else {
        return (Vec::new(), Vec::new());
    };
    let appdir_path = Path::new(appdir_os);
    let current: Vec<(OsString, OsString)> = vars
        .into_iter()
        .map(|(k, v)| (k.as_ref().to_os_string(), v.as_ref().to_os_string()))
        .collect();

    let find_var = |name: &str| -> Option<&OsStr> {
        current
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_os_str())
    };

    let mut to_set = Vec::new();
    let mut to_remove = Vec::new();

    for &name in APPIMAGE_PATH_LIST_VARS {
        let Some(raw) = find_var(name) else {
            continue;
        };
        let mut had_appdir = false;
        let kept: Vec<PathBuf> = std::env::split_paths(raw)
            .filter(|entry| {
                if path_is_inside_appdir(entry, appdir_path) {
                    had_appdir = true;
                    false
                } else {
                    true
                }
            })
            .collect();
        if !had_appdir {
            continue;
        }
        if kept.is_empty() {
            to_remove.push(name);
        } else if let Ok(joined) = std::env::join_paths(kept) {
            to_set.push((name, joined));
        } else {
            to_remove.push(name);
        }
    }

    for &name in APPIMAGE_SINGLE_PATH_VARS {
        let Some(raw) = find_var(name) else {
            continue;
        };
        if name == "GTK_THEME" || path_is_inside_appdir(Path::new(raw), appdir_path) {
            to_remove.push(name);
        }
    }

    for &name in APPIMAGE_RUNTIME_VARS {
        if find_var(name).is_some() {
            to_remove.push(name);
        }
    }

    for name in ["GST_REGISTRY_1_0", "GST_REGISTRY"] {
        if let Some(raw) = find_var(name)
            && Path::new(raw).file_name() == Some(OsStr::new("gst-registry-appimage.bin"))
        {
            to_remove.push(name);
        }
    }

    (to_set, to_remove)
}

/// Strips AppImage `LD_LIBRARY_PATH` and GTK/GStreamer overrides from a `std::process::Command`
/// intended to execute a host system binary.
pub fn strip_appimage_env(cmd: &mut std::process::Command) {
    let appdir = std::env::var_os("APPDIR");
    let (to_set, to_remove) = sanitize_host_env_from_iter(std::env::vars_os(), appdir.as_deref());
    for (k, v) in to_set {
        cmd.env(k, v);
    }
    for k in to_remove {
        cmd.env_remove(k);
    }
}

/// Strips AppImage `LD_LIBRARY_PATH` and GTK/GStreamer overrides from a `tokio::process::Command`
/// intended to execute a host system binary.
pub fn strip_appimage_env_tokio(cmd: &mut tokio::process::Command) {
    let appdir = std::env::var_os("APPDIR");
    let (to_set, to_remove) = sanitize_host_env_from_iter(std::env::vars_os(), appdir.as_deref());
    for (k, v) in to_set {
        cmd.env(k, v);
    }
    for k in to_remove {
        cmd.env_remove(k);
    }
}

pub(super) fn host_command(program: impl AsRef<OsStr>) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    strip_appimage_env(&mut cmd);
    cmd
}

pub(super) fn host_tokio_command(program: impl AsRef<OsStr>) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(program);
    strip_appimage_env_tokio(&mut cmd);
    cmd
}

/// Niceness for background child processes: well below playback and the UI, still above batch jobs.
const BACKGROUND_NICE: libc::c_int = 10;
/// `ioprio_set` target kind for one process (`IOPRIO_WHO_PROCESS` in `linux/ioprio.h`).
const IOPRIO_WHO_PROCESS: libc::c_int = 1;
/// Idle I/O scheduling class (`IOPRIO_CLASS_IDLE << IOPRIO_CLASS_SHIFT`): disk access only when
/// nothing else needs the disk.
const IOPRIO_IDLE: libc::c_int = 3 << 13;

pub(super) fn lower_child_priority(cmd: &mut tokio::process::Command) {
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

pub(super) fn lower_current_thread_priority() {
    // SAFETY: setpriority takes no pointers; on Linux, id 0 means the calling thread.
    unsafe {
        libc::setpriority(libc::PRIO_PROCESS, 0, 19);
    }
}

pub(super) async fn mark_executable(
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

pub(super) async fn replace_executable_file(
    staged: &Path,
    target: &Path,
    label: &str,
) -> Result<(), crate::commands::error::CommandError> {
    tokio::fs::rename(staged, target).await.map_err(|e| {
        crate::commands::error::CommandError::from(e).context(format!("Failed to install {label}"))
    })
}

pub(super) fn main_window_raw_handle(_app: &tauri::App) -> Option<isize> {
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

pub(super) fn init_environment(env: &StartupEnv) {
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

    if let Some(bundled_gst) = bundled_gst_plugins_dir(appdir.as_deref()) {
        // Bundled AppImage plugins match the bundled libgstreamer/libglib ABI.
        env.set("GST_PLUGIN_SYSTEM_PATH_1_0", &bundled_gst);
        env.set("GST_PLUGIN_PATH_1_0", &bundled_gst);
        env.remove("GST_PLUGIN_SYSTEM_PATH");
        env.remove("GST_PLUGIN_PATH");

        if let Some(scanner) = bundled_gst_scanner(appdir.as_deref()) {
            env.set("GST_PLUGIN_SCANNER_1_0", &scanner);
            env.set("GST_PLUGIN_SCANNER", &scanner);
        } else {
            env.remove("GST_PLUGIN_SCANNER_1_0");
            env.remove("GST_PLUGIN_SCANNER");
        }
    } else {
        // Fixes missing GStreamer plugins when running outside a self-contained GStreamer AppImage.
        let host_gst_dirs = [
            "/usr/lib/gstreamer-1.0",
            "/usr/lib64/gstreamer-1.0",
            "/usr/lib/x86_64-linux-gnu/gstreamer-1.0",
            "/usr/local/lib/gstreamer-1.0",
        ];
        let valid_gst_dirs: Vec<&str> = host_gst_dirs
            .into_iter()
            .filter(|dir| Path::new(dir).is_dir())
            .collect();
        if !valid_gst_dirs.is_empty() {
            let joined = valid_gst_dirs.join(":");
            for var in [
                "GST_PLUGIN_SYSTEM_PATH_1_0",
                "GST_PLUGIN_PATH_1_0",
                "GST_PLUGIN_PATH",
            ] {
                match std::env::var(var) {
                    Ok(current) if current.contains("/gstreamer-1.0") => {}
                    Ok(current) if !current.is_empty() => {
                        env.set(var, format!("{current}:{joined}"));
                    }
                    _ => env.set(var, &joined),
                }
            }
        }

        if std::env::var("GST_PLUGIN_SCANNER").is_err() {
            let scanner_paths = [
                "/usr/lib/gstreamer-1.0/gst-plugin-scanner",
                "/usr/lib64/gstreamer-1.0/gst-plugin-scanner",
                "/usr/lib/x86_64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner",
                "/usr/libexec/gstreamer-1.0/gst-plugin-scanner",
            ];
            if let Some(scanner) = scanner_paths.into_iter().find(|p| Path::new(p).is_file()) {
                env.set("GST_PLUGIN_SCANNER", scanner);
            }
        }
    }

    // WebKit2GTK helper processes (WebKitNetworkProcess, WebKitWebProcess)
    if std::env::var("WEBKIT_EXEC_PATH").is_err() {
        let webkit_paths = [
            "/usr/lib/webkit2gtk-4.1",
            "/usr/lib64/webkit2gtk-4.1",
            "/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1",
            "/usr/libexec/webkit2gtk-4.1",
        ];
        if let Some(wp) = webkit_paths.into_iter().find(|p| Path::new(p).is_dir()) {
            env.set("WEBKIT_EXEC_PATH", wp);
        }
    }
}

pub(super) fn configure_webview(app: &tauri::App) {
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
pub(super) fn watch_window_obscured(
    window: &tauri::WebviewWindow,
    on_change: impl Fn(bool) + 'static,
) {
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
