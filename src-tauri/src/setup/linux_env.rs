//! Linux/AppImage-specific environment variables and processes.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::sync::{OnceLock, RwLock};

static APP_RESOURCE_DIR: OnceLock<PathBuf> = OnceLock::new();
static APP_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();
static PREFERRED_YTDLP_OVERRIDE: RwLock<Option<PathBuf>> = RwLock::new(None);

/// Records Tauri's resolved resource directory once during app startup.
pub fn set_app_resource_dir(dir: PathBuf) {
    let _ = APP_RESOURCE_DIR.set(dir);
}

/// Records Tauri's resolved app data directory once during app startup.
pub fn set_app_data_dir(dir: PathBuf) {
    let _ = APP_DATA_DIR.set(dir);
}

/// Returns the user-writable managed `yt-dlp` binary path inside `data_dir`.
pub fn managed_ytdlp_path_in(data_dir: &Path) -> PathBuf {
    data_dir.join("bin").join("yt-dlp")
}

/// Returns the configured user-writable managed `yt-dlp` binary path, if `app_data_dir` was initialized.
pub fn managed_ytdlp_path() -> Option<PathBuf> {
    APP_DATA_DIR.get().map(|d| managed_ytdlp_path_in(d))
}

/// Updates the cached preferred `yt-dlp` binary path computed after version probing.
pub fn set_preferred_ytdlp_override(path: Option<PathBuf>) {
    if let Ok(mut guard) = PREFERRED_YTDLP_OVERRIDE.write() {
        *guard = path;
    }
}

pub fn is_executable_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .map(|m| m.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Resolves the first executable matching any name in `names` within a `PATH`-formatted string.
pub fn find_executable_path_in_path(
    path_var: Option<&OsStr>,
    names: &[&str],
) -> Option<(String, PathBuf)> {
    let raw_path = path_var?;
    for dir in std::env::split_paths(raw_path) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        for name in names {
            let candidate = dir.join(name);
            if is_executable_file(&candidate) {
                return Some(((*name).to_string(), candidate));
            }
        }
    }
    None
}

/// Resolves the bundled `yt-dlp` binary from explicit app paths (`resource_dir`, `current_exe`, `APPDIR`).
pub fn resolve_bundled_ytdlp_executable_from(
    resource_dir: Option<&Path>,
    current_exe: Option<&Path>,
    appdir: Option<&OsStr>,
) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(res) = resource_dir {
        candidates.push(res.join("bin").join("yt-dlp"));
    }
    if let Some(exe_dir) = current_exe.and_then(Path::parent) {
        candidates.push(exe_dir.join("bin").join("yt-dlp"));
        candidates.push(exe_dir.join("resources").join("bin").join("yt-dlp"));
        if let Some(prefix) = exe_dir.parent() {
            candidates.push(prefix.join("lib/Auralune/bin/yt-dlp"));
        }
        candidates.push(exe_dir.join("auralune-yt-dlp"));
    }
    if let Some(dir) = appdir.filter(|s| !s.is_empty()) {
        let base = Path::new(dir);
        candidates.push(base.join("usr/lib/Auralune/bin/yt-dlp"));
        candidates.push(base.join("usr/bin/auralune-yt-dlp"));
        candidates.push(base.join("usr/bin/yt-dlp"));
    }

    candidates.into_iter().find(|p| is_executable_file(p))
}

/// Pure resolver checking an optional managed override first, then bundled layouts, then `yt-dlp` on `PATH`.
pub fn resolve_ytdlp_executable_with_managed(
    managed_bin: Option<&Path>,
    resource_dir: Option<&Path>,
    current_exe: Option<&Path>,
    appdir: Option<&OsStr>,
) -> PathBuf {
    if let Some(managed) = managed_bin.filter(|p| is_executable_file(p)) {
        return managed.to_path_buf();
    }
    resolve_bundled_ytdlp_executable_from(resource_dir, current_exe, appdir)
        .unwrap_or_else(|| PathBuf::from("yt-dlp"))
}

/// Pure resolver for the bundled `yt-dlp` binary across Tauri resource dirs, `.deb`, and AppImage layouts.
pub fn resolve_ytdlp_executable_from(
    resource_dir: Option<&Path>,
    current_exe: Option<&Path>,
    appdir: Option<&OsStr>,
) -> PathBuf {
    resolve_ytdlp_executable_with_managed(None, resource_dir, current_exe, appdir)
}

/// Returns the bundled `yt-dlp` executable for the running process, if present.
pub fn resolve_bundled_ytdlp_executable() -> Option<PathBuf> {
    resolve_bundled_ytdlp_executable_from(
        APP_RESOURCE_DIR.get().map(PathBuf::as_path),
        std::env::current_exe().ok().as_deref(),
        std::env::var_os("APPDIR").as_deref(),
    )
}

/// Resolves the active `yt-dlp` binary (managed user update first, then version-checked system/bundled winner).
pub fn resolve_ytdlp_executable() -> PathBuf {
    let managed = managed_ytdlp_path();
    if let Some(ref m) = managed {
        if is_executable_file(m) {
            return m.clone();
        }
    }
    if let Ok(guard) = PREFERRED_YTDLP_OVERRIDE.read() {
        if let Some(ref chosen) = *guard {
            if is_executable_file(chosen) {
                return chosen.clone();
            }
        }
    }
    resolve_ytdlp_executable_with_managed(
        managed.as_deref(),
        APP_RESOURCE_DIR.get().map(PathBuf::as_path),
        std::env::current_exe().ok().as_deref(),
        std::env::var_os("APPDIR").as_deref(),
    )
}

/// Returns host `PATH` with any mounted `APPDIR` entries removed.
pub fn host_path_without_appdir() -> Option<OsString> {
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

/// Returns whether a bundled or system `yt-dlp` executable is available.
pub fn is_ytdlp_available() -> bool {
    let bin = resolve_ytdlp_executable();
    if bin.components().count() > 1 {
        return is_executable_file(&bin);
    }
    providers::youtube::find_executable_in_path(host_path_without_appdir().as_deref(), &["yt-dlp"])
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
        if let Some(raw) = find_var(name) {
            if Path::new(raw).file_name() == Some(OsStr::new("gst-registry-appimage.bin")) {
                to_remove.push(name);
            }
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

/// Builds a `std::process::Command` with AppImage library overrides stripped.
pub fn host_command(program: impl AsRef<OsStr>) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    strip_appimage_env(&mut cmd);
    cmd
}

/// Builds a `tokio::process::Command` with AppImage library overrides stripped.
pub fn host_tokio_command(program: impl AsRef<OsStr>) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(program);
    strip_appimage_env_tokio(&mut cmd);
    cmd
}

/// Builds a host-sanitized `tokio::process::Command` pointing at the bundled (or system) `yt-dlp`.
pub fn ytdlp_tokio_command() -> tokio::process::Command {
    host_tokio_command(resolve_ytdlp_executable())
}

/// Initialises the Linux environment variables (GStreamer, WebKit2GTK, glib).
pub fn init_linux_environment() {
    #[cfg(target_os = "linux")]
    {
        glib::set_prgname(Some("auralune"));
        glib::set_application_name("Auralune");

        let appdir = std::env::var_os("APPDIR").filter(|s| !s.is_empty());
        if appdir.is_some() {
            let reg_path = appimage_gst_registry_path(
                std::env::var_os("XDG_CACHE_HOME").as_deref(),
                std::env::var_os("HOME").as_deref(),
            );
            if let Some(parent) = reg_path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            std::env::set_var("GST_REGISTRY_1_0", &reg_path);
            std::env::set_var("GST_REGISTRY", &reg_path);
        }

        if let Some(bundled_gst) = bundled_gst_plugins_dir(appdir.as_deref()) {
            // Bundled AppImage plugins match the bundled libgstreamer/libglib ABI.
            // Host plugin paths (even if set by the user or install.sh) would fail to load
            // against the bundled libraries on distros with newer GStreamer (e.g. Arch 1.28 vs Ubuntu 1.24).
            std::env::set_var("GST_PLUGIN_SYSTEM_PATH_1_0", &bundled_gst);
            std::env::set_var("GST_PLUGIN_PATH_1_0", &bundled_gst);
            std::env::remove_var("GST_PLUGIN_SYSTEM_PATH");
            std::env::remove_var("GST_PLUGIN_PATH");

            if let Some(scanner) = bundled_gst_scanner(appdir.as_deref()) {
                std::env::set_var("GST_PLUGIN_SCANNER_1_0", &scanner);
                std::env::set_var("GST_PLUGIN_SCANNER", &scanner);
            } else {
                std::env::remove_var("GST_PLUGIN_SCANNER_1_0");
                std::env::remove_var("GST_PLUGIN_SCANNER");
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
                            std::env::set_var(var, format!("{current}:{joined}"));
                        }
                        _ => std::env::set_var(var, &joined),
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
                    std::env::set_var("GST_PLUGIN_SCANNER", scanner);
                }
            }
        }

        // WebKit2GTK helper processes (WebKitNetworkProcess, WebKitWebProcess)
        // In an AppImage, linuxdeploy sets GTK_EXE_PREFIX to resources inside the AppDir, so WebKit cannot find its child processes
        if std::env::var("WEBKIT_EXEC_PATH").is_err() {
            let webkit_paths = [
                "/usr/lib/webkit2gtk-4.1",
                "/usr/lib64/webkit2gtk-4.1",
                "/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1",
                "/usr/libexec/webkit2gtk-4.1",
            ];
            if let Some(wp) = webkit_paths.into_iter().find(|p| Path::new(p).is_dir()) {
                std::env::set_var("WEBKIT_EXEC_PATH", wp);
            }
        }
    }
}

/// Configures WebKitGTK on Linux for responsive, 1:1 scrolling and GPU compositing.
pub fn configure_linux_webview(app: &tauri::App) {
    #[cfg(target_os = "linux")]
    {
        use tauri::Manager;
        let Some(main_window) = app.get_webview_window("main") else {
            return;
        };
        if let Err(err) = main_window.with_webview(|webview| {
            use webkit2gtk::{
                HardwareAccelerationPolicy, SecurityManagerExt, SettingsExt, WebContextExt,
                WebViewExt,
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
    #[cfg(not(target_os = "linux"))]
    let _ = app;
}
