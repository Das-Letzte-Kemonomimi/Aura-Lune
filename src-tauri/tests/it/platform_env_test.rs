//! Unit tests for AppImage/Linux environment isolation and host-subprocess sanitization.

#![cfg(target_os = "linux")]

use auralune_desktop::platform::env::{
    JsRuntimeKind, YtDlpLaunch, appimage_gst_registry_path, bundled_gst_plugins_dir,
    bundled_gst_scanner, quick_ytdlp_launch, sanitize_host_env_from_iter, ytdlp_launch_args,
};
use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

#[test]
fn bundled_gst_plugins_dir_detected_only_when_directory_exists() {
    let base = std::env::temp_dir().join(format!("auralune-gst-dir-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    std::fs::create_dir_all(&base).unwrap();

    assert!(bundled_gst_plugins_dir(None).is_none());
    assert!(bundled_gst_plugins_dir(Some(OsStr::new(""))).is_none());
    assert!(bundled_gst_plugins_dir(Some(base.as_os_str())).is_none());

    let gst_dir = base.join("usr/lib/gstreamer-1.0");
    std::fs::create_dir_all(&gst_dir).unwrap();
    assert_eq!(
        bundled_gst_plugins_dir(Some(base.as_os_str())),
        Some(gst_dir)
    );

    let _ = std::fs::remove_dir_all(&base);
}

#[test]
fn bundled_gst_scanner_finds_ubuntu_or_flat_layout() {
    let base = std::env::temp_dir().join(format!("auralune-gst-scan-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let ubuntu_layout = base.join("usr/lib/gstreamer1.0/gstreamer-1.0");
    std::fs::create_dir_all(&ubuntu_layout).unwrap();
    let scanner = ubuntu_layout.join("gst-plugin-scanner");
    std::fs::write(&scanner, b"#!/bin/sh\n").unwrap();

    assert_eq!(bundled_gst_scanner(Some(base.as_os_str())), Some(scanner));

    let _ = std::fs::remove_dir_all(&base);
}

#[test]
fn sanitize_host_env_strips_appdir_entries_and_preserves_host_paths() {
    let appdir = Path::new("/tmp/.mount_auraluXYZ");
    let vars = [
        (
            "LD_LIBRARY_PATH",
            "/tmp/.mount_auraluXYZ/usr/lib:/tmp/.mount_auraluXYZ/usr/lib/x86_64-linux-gnu:/opt/custom/lib",
        ),
        (
            "XDG_DATA_DIRS",
            "/tmp/.mount_auraluXYZ/usr/share:/usr/local/share:/usr/share",
        ),
        ("GTK_EXE_PREFIX", "/tmp/.mount_auraluXYZ//usr"),
        (
            "GDK_PIXBUF_MODULE_FILE",
            "/tmp/.mount_auraluXYZ//usr/lib/gdk-pixbuf-2.0/loaders.cache",
        ),
        ("GTK_THEME", "Adwaita:dark"),
        (
            "GST_PLUGIN_SYSTEM_PATH_1_0",
            "/tmp/.mount_auraluXYZ/usr/lib/gstreamer-1.0",
        ),
        ("APPDIR", "/tmp/.mount_auraluXYZ"),
        (
            "APPIMAGE",
            "/home/u/.local/share/auralune/auralune.AppImage",
        ),
        ("HOME", "/home/u"),
    ];

    let (to_set, to_remove) = sanitize_host_env_from_iter(vars, Some(appdir.as_os_str()));
    let set_map: HashMap<&str, String> = to_set
        .into_iter()
        .map(|(k, v)| (k, v.to_string_lossy().into_owned()))
        .collect();

    assert_eq!(
        set_map.get("LD_LIBRARY_PATH").map(String::as_str),
        Some("/opt/custom/lib")
    );
    assert_eq!(
        set_map.get("XDG_DATA_DIRS").map(String::as_str),
        Some("/usr/local/share:/usr/share")
    );
    assert!(to_remove.contains(&"GST_PLUGIN_SYSTEM_PATH_1_0"));
    assert!(to_remove.contains(&"GTK_EXE_PREFIX"));
    assert!(to_remove.contains(&"GDK_PIXBUF_MODULE_FILE"));
    assert!(to_remove.contains(&"GTK_THEME"));
    assert!(to_remove.contains(&"APPDIR"));
    assert!(to_remove.contains(&"APPIMAGE"));
    assert!(!to_remove.contains(&"HOME"));
}

#[test]
fn sanitize_host_env_is_noop_when_not_in_appimage() {
    let vars = [("LD_LIBRARY_PATH", "/usr/local/lib"), ("HOME", "/home/u")];
    let (to_set, to_remove) = sanitize_host_env_from_iter(vars, None);
    assert!(to_set.is_empty());
    assert!(to_remove.is_empty());
}

#[test]
fn appimage_gst_registry_path_isolates_from_host_gstreamer_cache() {
    assert_eq!(
        appimage_gst_registry_path(
            Some(OsStr::new("/tmp/xdg-cache")),
            Some(OsStr::new("/home/u"))
        ),
        PathBuf::from("/tmp/xdg-cache/auralune/gst-registry-appimage.bin")
    );
    assert_eq!(
        appimage_gst_registry_path(None, Some(OsStr::new("/home/u"))),
        PathBuf::from("/home/u/.cache/auralune/gst-registry-appimage.bin")
    );
}

#[test]
fn sanitize_host_env_removes_appimage_gst_registry_override() {
    let appdir = Path::new("/tmp/.mount_auraluXYZ");
    let vars = [
        ("APPDIR", "/tmp/.mount_auraluXYZ"),
        (
            "GST_REGISTRY_1_0",
            "/home/u/.cache/auralune/gst-registry-appimage.bin",
        ),
        (
            "GST_REGISTRY",
            "/home/u/.cache/auralune/gst-registry-appimage.bin",
        ),
    ];
    let (_to_set, to_remove) = sanitize_host_env_from_iter(vars, Some(appdir.as_os_str()));
    assert!(to_remove.contains(&"GST_REGISTRY_1_0"));
    assert!(to_remove.contains(&"GST_REGISTRY"));
}

fn write_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, b"#!/bin/sh\n").unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

#[test]
fn quick_ytdlp_launch_prefers_managed_copies_over_path() {
    let base = std::env::temp_dir().join(format!("auralune-launch-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    let data_dir = base.join("data");
    let path_dir = base.join("path");
    std::fs::create_dir_all(&path_dir).unwrap();
    let path_var = path_dir.as_os_str();

    // Nothing anywhere: no executable, no runtime.
    assert_eq!(
        quick_ytdlp_launch(Some(&data_dir), Some(path_var)),
        YtDlpLaunch::default()
    );

    // System tools only: yt-dlp and node from PATH.
    write_executable(&path_dir.join("yt-dlp"));
    write_executable(&path_dir.join("node"));
    let system = quick_ytdlp_launch(Some(&data_dir), Some(path_var));
    assert_eq!(system.executable, Some(path_dir.join("yt-dlp")));
    assert_eq!(
        system.js_runtime,
        Some((JsRuntimeKind::Node, path_dir.join("node")))
    );

    // System deno beats node.
    write_executable(&path_dir.join("deno"));
    let with_deno = quick_ytdlp_launch(Some(&data_dir), Some(path_var));
    assert_eq!(
        with_deno.js_runtime,
        Some((JsRuntimeKind::Deno, path_dir.join("deno")))
    );

    // Managed copies win over PATH.
    write_executable(&data_dir.join("bin/yt-dlp"));
    write_executable(&data_dir.join("bin/deno"));
    let managed = quick_ytdlp_launch(Some(&data_dir), Some(path_var));
    assert_eq!(managed.executable, Some(data_dir.join("bin/yt-dlp")));
    assert_eq!(
        managed.js_runtime,
        Some((JsRuntimeKind::Deno, data_dir.join("bin/deno")))
    );

    let _ = std::fs::remove_dir_all(&base);
}

#[test]
fn ytdlp_launch_args_always_name_the_runtime_explicitly() {
    assert!(ytdlp_launch_args(&YtDlpLaunch::default()).is_empty());

    let node = YtDlpLaunch {
        executable: Some(PathBuf::from("/usr/bin/yt-dlp")),
        js_runtime: Some((JsRuntimeKind::Node, PathBuf::from("/usr/bin/node"))),
        ..Default::default()
    };
    // Node only works when yt-dlp's default (deno) list is cleared first.
    assert_eq!(
        ytdlp_launch_args(&node),
        vec![
            OsStr::new("--no-js-runtimes").to_os_string(),
            OsStr::new("--js-runtimes").to_os_string(),
            OsStr::new("node:/usr/bin/node").to_os_string(),
        ]
    );

    let deno = YtDlpLaunch {
        executable: None,
        js_runtime: Some((JsRuntimeKind::Deno, PathBuf::from("/data/bin/deno"))),
        ..Default::default()
    };
    assert_eq!(
        ytdlp_launch_args(&deno).last().map(|s| s.to_os_string()),
        Some(OsStr::new("deno:/data/bin/deno").to_os_string())
    );
}

#[test]
fn ytdlp_launch_args_skip_the_runtime_options_on_a_yt_dlp_that_predates_them() {
    let launch = |version: Option<&str>| YtDlpLaunch {
        executable: Some(PathBuf::from("/usr/bin/yt-dlp")),
        js_runtime: Some((JsRuntimeKind::Deno, PathBuf::from("/usr/bin/deno"))),
        version: version.map(str::to_string),
    };

    // `--js-runtimes` arrived in 2025.11.12; older builds reject it as an unknown option.
    assert!(ytdlp_launch_args(&launch(Some("2024.04.09"))).is_empty());
    assert!(ytdlp_launch_args(&launch(Some("2025.11.11"))).is_empty());
    assert_eq!(ytdlp_launch_args(&launch(Some("2025.11.12"))).len(), 3);
    assert_eq!(ytdlp_launch_args(&launch(Some("2026.12.06"))).len(), 3);
    // Not probed yet (or unreadable): keep the explicit runtime, as managed copies are current.
    assert_eq!(ytdlp_launch_args(&launch(None)).len(), 3);
}

/// Niceness of the process whose `/proc/<pid>/stat` line this is (field 19).
fn stat_nice(stat: &str) -> i32 {
    let after_comm = &stat[stat.rfind(')').expect("comm field") + 2..];
    after_comm
        .split_whitespace()
        .nth(16)
        .expect("nice field")
        .parse()
        .expect("numeric nice")
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn lower_child_priority_starts_the_child_at_background_niceness() {
    let own_nice = stat_nice(&std::fs::read_to_string("/proc/self/stat").unwrap());

    let mut cmd = tokio::process::Command::new("cat");
    cmd.arg("/proc/self/stat");
    auralune_desktop::platform::env::lower_child_priority(&mut cmd);
    let output = cmd.output().await.expect("cat runs");
    assert!(output.status.success());
    let child_nice = stat_nice(&String::from_utf8_lossy(&output.stdout));

    // Lowering priority always works; raising it back (an app already above 10) never does.
    assert_eq!(child_nice, own_nice.max(10));
}
