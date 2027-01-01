//! System information and settings.

use super::error::CommandError;
use super::ui_settings;
use crate::AppState;
use crate::setup::app_init::{
    AUTOPLAY_SETTING, DESKTOP_NOTIFICATIONS_SETTING, LISTENING_HISTORY_SETTING,
};
use crate::setup::background_covers::SETTING_AUTO_FETCH_COVERS_BG;
use crate::setup::library_watcher::WATCH_FOLDERS_SETTING;
use domain::window::{DEFAULT_WINDOW_SIZE, MIN_WINDOW_SIZE, MiniPlayerMemory, WindowLayout};
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use tauri::State;
use tracing::{debug, info};

/// One stored setting. Only the keys in `ui_settings` can be read.
#[tauri::command]
pub async fn get_app_setting(
    key: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, CommandError> {
    ui_settings::ensure_ui_may_read(&key)?;
    Ok(state.db.get_app_setting(&key).await?)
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
    let enabled = value != "false";
    let settings = &state.settings;
    match key.as_str() {
        "close_to_tray" => {
            settings.close_to_tray.store(enabled, Ordering::Relaxed);
            crate::setup::tray::sync_tray_visibility(&app_handle, enabled);
        }
        LISTENING_HISTORY_SETTING => settings.listening_history.store(enabled, Ordering::Relaxed),
        DESKTOP_NOTIFICATIONS_SETTING => {
            settings
                .desktop_notifications
                .store(enabled, Ordering::Relaxed);
        }
        AUTOPLAY_SETTING => settings.autoplay.store(enabled, Ordering::Relaxed),
        SETTING_AUTO_FETCH_COVERS_BG => {
            // Stored first: the worker reads it as soon as it wakes.
            settings.auto_fetch_covers.store(enabled, Ordering::Relaxed);
            if enabled {
                state.jobs.cover_sync.notify.notify_one();
            }
        }
        WATCH_FOLDERS_SETTING => state.jobs.watched_folders_changed.notify_one(),
        _ => {}
    }
    Ok(())
}

#[tauri::command]
pub async fn show_desktop_notification(
    title: String,
    body: String,
    icon: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    if !state.settings.desktop_notifications.load(Ordering::Relaxed) {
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
