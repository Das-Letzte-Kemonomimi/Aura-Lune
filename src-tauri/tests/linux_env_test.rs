//! Unit tests for AppImage/Linux environment isolation and host-subprocess sanitization.

use auralune_desktop::setup::linux_env::{
    appimage_gst_registry_path, bundled_gst_plugins_dir, bundled_gst_scanner,
    resolve_ytdlp_executable_from, resolve_ytdlp_executable_with_managed,
    sanitize_host_env_from_iter,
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
        ("GDK_PIXBUF_MODULE_FILE", "/tmp/.mount_auraluXYZ//usr/lib/gdk-pixbuf-2.0/loaders.cache"),
        ("GTK_THEME", "Adwaita:dark"),
        ("GST_PLUGIN_SYSTEM_PATH_1_0", "/tmp/.mount_auraluXYZ/usr/lib/gstreamer-1.0"),
        ("APPDIR", "/tmp/.mount_auraluXYZ"),
        ("APPIMAGE", "/home/u/.local/share/auralune/auralune.AppImage"),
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

#[test]
fn resolve_ytdlp_executable_prefers_bundled_layouts_before_system_fallback() {
    use std::os::unix::fs::PermissionsExt;

    let base = std::env::temp_dir().join(format!("auralune-ytdlp-res-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);

    // Fallback when nothing bundled exists.
    assert_eq!(
        resolve_ytdlp_executable_from(Some(&base), None, None),
        PathBuf::from("yt-dlp")
    );

    // .deb / relative lib layout from current_exe (/usr/bin/auralune-desktop -> /usr/lib/Auralune/bin/yt-dlp)
    let deb_bin_dir = base.join("usr/bin");
    let deb_res_bin = base.join("usr/lib/Auralune/bin");
    std::fs::create_dir_all(&deb_bin_dir).unwrap();
    std::fs::create_dir_all(&deb_res_bin).unwrap();
    let exe_path = deb_bin_dir.join("auralune-desktop");
    let bundled_deb = deb_res_bin.join("yt-dlp");
    std::fs::write(&exe_path, b"bin").unwrap();
    std::fs::write(&bundled_deb, b"#!/bin/sh\n").unwrap();
    std::fs::set_permissions(&bundled_deb, std::fs::Permissions::from_mode(0o755)).unwrap();

    assert_eq!(
        resolve_ytdlp_executable_from(None, Some(&exe_path), None),
        bundled_deb
    );

    // Explicit resource_dir wins first.
    let res_root = base.join("res");
    let res_bin_dir = res_root.join("bin");
    std::fs::create_dir_all(&res_bin_dir).unwrap();
    let res_ytdlp = res_bin_dir.join("yt-dlp");
    std::fs::write(&res_ytdlp, b"#!/bin/sh\n").unwrap();
    std::fs::set_permissions(&res_ytdlp, std::fs::Permissions::from_mode(0o755)).unwrap();

    assert_eq!(
        resolve_ytdlp_executable_from(Some(&res_root), Some(&exe_path), None),
        res_ytdlp
    );

    // Managed override wins even over explicit resource_dir / bundled layouts.
    let managed_ytdlp = base.join("data/bin/yt-dlp");
    std::fs::create_dir_all(managed_ytdlp.parent().unwrap()).unwrap();
    std::fs::write(&managed_ytdlp, b"#!/bin/sh\n").unwrap();
    std::fs::set_permissions(&managed_ytdlp, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(
        resolve_ytdlp_executable_with_managed(
            Some(&managed_ytdlp),
            Some(&res_root),
            Some(&exe_path),
            None
        ),
        managed_ytdlp
    );

    let _ = std::fs::remove_dir_all(&base);
}
