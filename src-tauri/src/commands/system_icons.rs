//! Linux desktop integration icons, window/tray icons, and `.desktop` identity files.

use super::error::CommandError;
use crate::AppState;
use std::path::Path;
use tauri::{Manager, State};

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

    // 2. Sync OS desktop entries/icons (hicolor + .desktop on Linux; no-op on Windows).
    crate::platform::icons::sync_os_desktop_identity(icon_bytes);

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
