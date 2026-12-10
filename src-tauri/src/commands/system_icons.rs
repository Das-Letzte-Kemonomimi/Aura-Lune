//! Linux desktop integration icons, window/tray icons, and `.desktop` identity files.

use super::error::CommandError;
use crate::AppState;
use std::path::Path;
use tauri::{Manager, State};

/// The installation's identity on the system (stable / dev channel), used for icon names and the .desktop entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallIdentity {
    pub app_id: &'static str,
    pub display_name: &'static str,
    pub is_dev: bool,
}

/// The dev channel is recognised by `AURALUNE_CHANNEL=dev` (set by the `install.sh` launcher)
/// or by the AppImage path (`auralune-dev`). Everything else is the stable channel.
pub fn install_identity(channel_env: Option<&str>, appimage: Option<&str>) -> InstallIdentity {
    let is_dev = channel_env == Some("dev") || appimage.is_some_and(|p| p.contains("auralune-dev"));
    if is_dev {
        InstallIdentity {
            app_id: "auralune-dev",
            display_name: "Auralune (Dev)",
            is_dev,
        }
    } else {
        InstallIdentity {
            app_id: "auralune",
            display_name: "Auralune",
            is_dev,
        }
    }
}

pub(crate) fn write_file_if_changed(path: &Path, expected: &[u8]) -> std::io::Result<bool> {
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() == expected.len() as u64 {
            if let Ok(existing) = std::fs::read(path) {
                if existing == expected {
                    return Ok(false);
                }
            }
        }
    }
    std::fs::write(path, expected)?;
    Ok(true)
}

pub(crate) fn normalize_icon_style(style: &str) -> &'static str {
    if style == "classic" {
        "classic"
    } else {
        "lineout"
    }
}

pub(crate) fn app_icon_bytes(style: &str) -> &'static [u8] {
    // App icons embedded in the binary, with no dependency on local developer paths.
    if normalize_icon_style(style) == "classic" {
        include_bytes!("../../icons/icon_classic.png")
    } else {
        include_bytes!("../../icons/icon_lineout.png")
    }
}

pub fn update_system_icons(app: &tauri::AppHandle, style: &str) -> Result<(), CommandError> {
    let clean_style = normalize_icon_style(style);
    let icon_bytes = app_icon_bytes(clean_style);

    // 1. Update the Tauri window icon and tray icon on the fly
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(tauri_icon) = tauri::image::Image::from_bytes(icon_bytes) {
            let _ = window.set_icon(tauri_icon);
        }
    }
    crate::setup::tray::update_tray_icon(app, clean_style);

    // The Flatpak ships its own icon and desktop entry, and cannot write the host's.
    if crate::setup::is_flatpak() {
        return Ok(());
    }

    let identity = install_identity(
        std::env::var("AURALUNE_CHANNEL").ok().as_deref(),
        std::env::var("APPIMAGE").ok().as_deref(),
    );

    // 2. Install into ~/.local/share/icons/hicolor for Wayland / KDE Plasma
    if let Some(home) = std::env::var_os("HOME") {
        let base_icons = std::path::PathBuf::from(home.clone()).join(".local/share/icons/hicolor");
        let sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
        let mut icons_changed = false;
        for s in sizes {
            let dir = base_icons.join(format!("{s}x{s}/apps"));
            let _ = std::fs::create_dir_all(&dir);

            // The icon comes only from resources embedded in the app (never from /tmp,
            // where any user could plant a file).
            if matches!(
                write_file_if_changed(&dir.join(format!("{}.png", identity.app_id)), icon_bytes),
                Ok(true)
            ) {
                icons_changed = true;
            }
            if !identity.is_dev
                && matches!(
                    write_file_if_changed(&dir.join("auralune-desktop.png"), icon_bytes),
                    Ok(true)
                )
            {
                icons_changed = true;
            }
        }

        // 3. Update the .desktop files in ~/.local/share/applications
        // The dev channel has its own `auralune-dev.desktop` entry created by install.sh (Exec points at
        // its launcher), so we neither overwrite it nor create a stable entry.
        if !identity.is_dev {
            let apps_dir = std::path::PathBuf::from(home).join(".local/share/applications");
            let _ = std::fs::create_dir_all(&apps_dir);
            let desktop_content = r#"[Desktop Entry]
Name=Auralune
GenericName=Music Player
GenericName[pl]=Odtwarzacz muzyki
Comment=Poweramp & foobar2000 inspired Linux music player with anime aesthetics and real-time DSP
Comment[pl]=Inspirowany Powerampem i foobar2000 odtwarzacz muzyki dla Linuksa z estetyką anime i silnikiem DSP
Exec=auralune %U
Icon=auralune
Terminal=false
Type=Application
Categories=AudioVideo;Audio;Player;
MimeType=audio/flac;audio/mpeg;audio/ogg;audio/opus;audio/x-wav;audio/aac;audio/m4a;audio/x-m4a;
StartupNotify=true
StartupWMClass=auralune
Keywords=audio;music;player;dsp;soundtouch;rubberband;mpris;pipewire;
"#;
            let desktop_bytes = desktop_content.as_bytes();
            let _ = write_file_if_changed(&apps_dir.join("auralune.desktop"), desktop_bytes);
            let _ =
                write_file_if_changed(&apps_dir.join("auralune-desktop.desktop"), desktop_bytes);
        }

        // 4. Refresh the icon cache only when at least one icon changed on disk.
        if icons_changed {
            let _ = crate::setup::host_command("gtk-update-icon-cache")
                .arg("-f")
                .arg("-t")
                .arg(base_icons)
                .output();
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn set_app_icon_style(
    style: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    let clean = normalize_icon_style(&style);
    state.db.set_app_setting("app_icon_style", clean).await?;
    if let Ok(mut guard) = state.app_icon_style.write() {
        *guard = clean.to_string();
    }

    // ~20 file writes and `gtk-update-icon-cache`, so off the Tokio threads.
    tokio::task::spawn_blocking(move || update_system_icons(&app, clean)).await??;
    Ok(clean.to_string())
}

#[tauri::command]
pub async fn get_app_icon_style(state: State<'_, AppState>) -> Result<String, CommandError> {
    let style = state
        .db
        .get_app_setting("app_icon_style")
        .await?
        .unwrap_or_else(|| "lineout".to_string());
    Ok(style)
}

#[cfg(test)]
#[path = "system_icons_test.rs"]
mod tests;
