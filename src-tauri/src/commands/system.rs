//! System, configuration, transcoding, and network import.

use super::error::CommandError;
use super::ui_settings;
use crate::AppState;
use audio_engine::Transcoder;
use domain::transcode::{DspExportSettings, ExportFormat, TimeRange};
use domain::window::{DEFAULT_WINDOW_SIZE, MIN_WINDOW_SIZE, MiniPlayerMemory, WindowLayout};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use tauri::{Emitter, State};
use tracing::{debug, info};

/// One stored setting. Only the keys in `ui_settings` can be read.
#[tauri::command]
pub async fn get_app_setting(
    key: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, CommandError> {
    ui_settings::ensure_ui_may_read(&key)?;
    state
        .db
        .get_app_setting(&key)
        .await
        .map_err(CommandError::from)
}

/// Every setting the UI may read at once, so it starts with one call instead of one per setting.
#[tauri::command]
pub async fn get_all_app_settings(
    state: State<'_, AppState>,
) -> Result<HashMap<String, String>, CommandError> {
    Ok(ui_settings::readable_by_ui(
        state.db.list_app_settings().await?,
    ))
}

/// Saves a setting and applies it where the backend keeps a copy. Only the writable keys in
/// `ui_settings` are accepted.
#[tauri::command]
pub async fn set_app_setting(
    key: String,
    value: String,
    state: State<'_, AppState>,
    app_handle: tauri::AppHandle,
) -> Result<(), CommandError> {
    ui_settings::ensure_ui_may_write(&key)?;
    state.db.set_app_setting(&key, &value).await?;
    if key == "close_to_tray" {
        let enabled = value != "false";
        state
            .settings
            .close_to_tray
            .store(enabled, std::sync::atomic::Ordering::Relaxed);
        crate::setup::tray::sync_tray_visibility(&app_handle, enabled);
    } else if key == crate::setup::app_init::LISTENING_HISTORY_SETTING {
        state
            .settings
            .listening_history
            .store(value != "false", std::sync::atomic::Ordering::Relaxed);
    } else if key == crate::setup::app_init::DESKTOP_NOTIFICATIONS_SETTING {
        state
            .settings
            .desktop_notifications
            .store(value != "false", std::sync::atomic::Ordering::Relaxed);
    } else if key == crate::setup::app_init::AUTOPLAY_SETTING {
        state
            .settings
            .autoplay
            .store(value != "false", std::sync::atomic::Ordering::Relaxed);
    } else if key == crate::setup::background_covers::SETTING_AUTO_FETCH_COVERS_BG {
        let enabled = value != "false";
        // Stored first: the worker reads it as soon as it wakes.
        state
            .settings
            .auto_fetch_covers
            .store(enabled, std::sync::atomic::Ordering::Relaxed);
        if enabled {
            state.jobs.cover_sync.notify.notify_one();
        }
    } else if key == crate::setup::library_watcher::WATCH_FOLDERS_SETTING {
        state.jobs.watched_folders_changed.notify_one();
    }
    Ok(())
}

/// Converts a file and returns where the result was saved. A file that already has the chosen name
/// is kept; the new one then gets a number, as in `song (2).opus`.
#[tauri::command]
pub async fn transcode_file(
    app_handle: tauri::AppHandle,
    input_path: String,
    output_path: String,
    format: ExportFormat,
    dsp_settings: Option<DspExportSettings>,
    time_range: Option<TimeRange>,
) -> Result<String, CommandError> {
    let input_path = if input_path.starts_with("http://") || input_path.starts_with("https://") {
        input_path
    } else {
        super::paths::ensure_readable_async(
            audio_engine::uri::local_path(&input_path),
            super::paths::AUDIO_EXTENSIONS,
        )
        .await?
        .to_string_lossy()
        .into_owned()
    };
    let chosen_path = PathBuf::from(&output_path);
    let target = chosen_path.clone();
    let output_path = tokio::task::spawn_blocking(move || super::paths::ensure_exportable(&target))
        .await??
        .to_string_lossy()
        .into_owned();
    info!(
        "Tauri command: transcode_file('{}' -> '{}')",
        input_path, output_path
    );
    let app = app_handle.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let written = Transcoder::transcode_with_dsp_and_progress(
            &input_path,
            &output_path,
            format,
            dsp_settings.as_ref(),
            time_range.as_ref(),
            Some(move |percent: f64, pos_ms: u64, dur_ms: u64| {
                let _ = app.emit(
                    "transcode_progress",
                    serde_json::json!({
                        "percent": percent,
                        "position_ms": pos_ms,
                        "duration_ms": dur_ms,
                    }),
                );
            }),
        )?;
        let shown = super::paths::in_chosen_folder(&chosen_path, written);
        Ok(shown.to_string_lossy().into_owned())
    })
    .await?
}

#[tauri::command]
pub fn get_app_version() -> Result<String, CommandError> {
    Ok(env!("CARGO_PKG_VERSION").to_string())
}

#[tauri::command]
pub async fn show_desktop_notification(
    title: String,
    body: String,
    icon: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    if !state
        .settings
        .desktop_notifications
        .load(std::sync::atomic::Ordering::Relaxed)
    {
        return Ok(());
    }
    crate::platform::notifications::show_notification(title, body, icon).await
}

/// Shows the main window for the first time, after WebKitGTK has committed its first full-size
/// frame. Idempotent: subsequent calls from the frontend or the safety timer are no-ops.
pub fn reveal_main_window_internal(app: &tauri::AppHandle, state: &AppState) {
    if state
        .window_revealed
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
    {
        debug!("reveal_main_window: showing main window for the first time");
        crate::setup::tray::show_main_window(app);
    }
}

#[tauri::command]
pub fn reveal_main_window(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    reveal_main_window_internal(&app, &state);
    Ok(())
}

/// How much of the main window can be seen. Changes arrive with `auralune://window-activity`; this
/// is for a page that has just loaded.
#[tauri::command]
pub fn get_window_activity(
    state: State<'_, AppState>,
) -> Result<crate::setup::window_activity::WindowActivity, CommandError> {
    Ok(state.window_activity.current())
}

/// Keeps the visuals at full speed while another window has the focus. The big screen asks for
/// this, because it is watched from a distance, and so does the user's setting.
#[tauri::command]
pub fn set_full_speed_in_background(
    enabled: bool,
    app: tauri::AppHandle,
) -> Result<(), CommandError> {
    crate::setup::window_activity::update(&app, move |signals| signals.full_speed = enabled);
    Ok(())
}

/// Turns the main window into the floating mini player and back. Entering remembers the window's
/// size, position and maximized state; leaving puts them back. Window errors reach the caller.
#[tauri::command]
pub fn set_mini_player_mode(
    mini: bool,
    window: tauri::Window,
    memory: State<'_, MiniPlayerMemory>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_mini_player_mode({})", mini);
    if mini {
        enter_mini_player(&window, &memory)
    } else {
        leave_mini_player(&window, &memory)
    }
}

fn enter_mini_player(
    window: &tauri::Window,
    memory: &MiniPlayerMemory,
) -> Result<(), CommandError> {
    let maximized = window.is_maximized()?;
    // The normal size is only readable once the window is not maximized.
    if maximized {
        window.unmaximize()?;
    }
    // The content size, because that is what `set_size` takes when it is put back.
    let size = window.inner_size()?;
    // Some platforms (Wayland) do not report a position: then it is simply not restored.
    let position = window.outer_position().ok().map(|p| (p.x, p.y));
    memory.remember(WindowLayout {
        width: size.width,
        height: size.height,
        position,
        maximized,
    });

    window.set_min_size(Some(tauri::LogicalSize::new(320.0, 120.0)))?;
    window.set_size(tauri::LogicalSize::new(360.0, 150.0))?;
    window.set_always_on_top(true)?;
    Ok(())
}

fn leave_mini_player(
    window: &tauri::Window,
    memory: &MiniPlayerMemory,
) -> Result<(), CommandError> {
    window.set_always_on_top(false)?;
    let (min_width, min_height) = MIN_WINDOW_SIZE;
    window.set_min_size(Some(tauri::LogicalSize::new(
        f64::from(min_width),
        f64::from(min_height),
    )))?;
    let Some(layout) = memory.take() else {
        let (width, height) = DEFAULT_WINDOW_SIZE;
        window.set_size(tauri::LogicalSize::new(f64::from(width), f64::from(height)))?;
        return Ok(());
    };
    window.set_size(tauri::PhysicalSize::new(layout.width, layout.height))?;
    if let Some((x, y)) = layout.position {
        window.set_position(tauri::PhysicalPosition::new(x, y))?;
    }
    if layout.maximized {
        window.maximize()?;
    }
    Ok(())
}
