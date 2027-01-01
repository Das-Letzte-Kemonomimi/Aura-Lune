//! System tray setup and main window event handling.

use super::window_activity::{self, WindowSignals};
use crate::AppState;
use crate::commands::error::CommandError;
use crate::commands::playback::play_pause_internal;
use crate::commands::queue::{play_next_internal, play_previous_internal};
use audio_engine::sync::RwLockExt;
use std::sync::atomic::Ordering;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewWindow};
use tracing::warn;

pub const TRAY_ID: &str = "main_tray";

fn load_tray_icon<'a>(app: &'a AppHandle, style: &str) -> Option<tauri::image::Image<'a>> {
    let bytes = crate::commands::system_icons::app_icon_bytes(style);
    match tauri::image::Image::from_bytes(bytes) {
        Ok(icon) => Some(icon),
        Err(e) => {
            warn!("Failed to decode tray icon for style '{style}': {e}");
            app.default_window_icon().cloned()
        }
    }
}

/// Builds and registers the system tray icon and menu if it does not already exist.
fn create_tray_icon(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    if app.tray_by_id(TRAY_ID).is_some() {
        return Ok(());
    }

    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("tray_show", "🌸 Show Auralune")?,
            &item("tray_play_pause", "⏯️ Play / Pause")?,
            &item("tray_next", "⏭️ Next Track")?,
            &item("tray_prev", "⏮️ Previous Track")?,
            &item("tray_quit", "🚪 Quit")?,
        ],
    )?;

    let icon_style = app
        .state::<AppState>()
        .settings
        .icon_style
        .read_safe()
        .clone();

    let Some(icon) = load_tray_icon(app, &icon_style) else {
        return Ok(());
    };
    let mut builder = TrayIconBuilder::with_id(TRAY_ID);
    // The panel reads the icon from a file. The sandbox's runtime directory is private,
    // but the app's cache directory has the same path on the host.
    if crate::platform::env::is_flatpak() {
        builder = builder.temp_dir_path(app.path().app_cache_dir()?.join("tray"));
    }
    builder
        .icon(icon)
        .tooltip("Auralune — Kitsune Music Player")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| on_menu_item(app, event.id.as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                on_icon_click(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn on_menu_item(app: &AppHandle, id: &str) {
    match id {
        "tray_show" => show_main_window(app),
        "tray_play_pause" => control(app, play_pause_internal),
        "tray_next" => control(app, play_next_internal),
        "tray_prev" => control(app, play_previous_internal),
        // Clean-up (ticker, Waybar, IPC) is done by `shutdown::on_exit`.
        "tray_quit" => app.exit(0),
        _ => {}
    }
}

/// Controls the playback through the same paths as the UI commands: MPRIS, Discord and the queue
/// save stay consistent, and the UI gets the new status from the playback ticker event.
/// Off the GTK thread, because micro-fades sleep briefly.
fn control<T: 'static>(app: &AppHandle, action: fn(&AppState) -> Result<T, CommandError>) {
    let state = app.state::<AppState>().inner().clone();
    state.rt.clone().spawn_blocking(move || {
        if let Err(e) = action(&state) {
            warn!("Tray: controlling the playback failed: {e}");
        }
    });
}

fn on_icon_click(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    if click_hides_window(visible, minimized) {
        hide_to_tray(app, &window);
    } else {
        show_main_window(app);
    }
}

fn hide_to_tray(app: &AppHandle, window: &WebviewWindow) {
    let _ = window.hide();
    window_activity::update(app, |signals| signals.in_tray = true);
    super::window_layout::save_in_background(app, &app.state::<AppState>());
}

/// Whether a click on the tray icon hides the window; otherwise it brings the window back.
/// Windows still reports a minimized window as visible.
fn click_hides_window(visible: bool, minimized: bool) -> bool {
    visible && !minimized
}

/// Brings the main window to the front, also from the tray or the taskbar.
pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    if let Some(state) = app.try_state::<AppState>() {
        // Marked as revealed, so the safety timer does not show it again after a later hide.
        state.window_revealed.store(true, Ordering::SeqCst);
        window_activity::update(app, WindowSignals::mark_shown);
        window_activity::check_focus_later(app, &state);
    }
}

/// Updates the system tray icon on the main thread when `app_icon_style` changes.
pub fn update_tray_icon(app: &AppHandle, style: &str) {
    let app_handle = app.clone();
    let style = crate::commands::system_icons::normalize_icon_style(style).to_string();
    if let Err(e) = app.run_on_main_thread(move || {
        if let Some(tray) = app_handle.tray_by_id(TRAY_ID)
            && let Some(icon) = load_tray_icon(&app_handle, &style)
            && let Err(e) = tray.set_icon(Some(icon))
        {
            warn!("Failed to update system tray icon: {e}");
        }
    }) {
        warn!("Failed to schedule tray icon update on main thread: {e}");
    }
}

/// Creates or removes the system tray icon on the main thread when `close_to_tray` changes.
pub fn sync_tray_visibility(app: &AppHandle, enabled: bool) {
    let app_handle = app.clone();
    if let Err(e) = app.run_on_main_thread(move || {
        if enabled {
            if let Err(e) = create_tray_icon(&app_handle) {
                warn!("Failed to create system tray icon: {e}");
            }
        } else {
            let _ = app_handle.remove_tray_by_id(TRAY_ID);
        }
    }) {
        warn!("Failed to schedule tray visibility sync on main thread: {e}");
    }
}

/// Sets up the system tray icon and menu (when enabled), and minimising to the tray when the window closes.
pub fn setup_tray_and_window_events(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let close_to_tray = app
        .state::<AppState>()
        .settings
        .close_to_tray
        .load(Ordering::Relaxed);
    if close_to_tray && let Err(e) = create_tray_icon(app.handle()) {
        warn!("Failed to initialize system tray icon: {e}");
    }

    // Minimise to the system tray when the window closes
    if let Some(main_window) = app.get_webview_window("main") {
        window_activity::watch_compositor(&main_window);
        let main_window_clone = main_window.clone();
        let app_handle = app.handle().clone();
        main_window.on_window_event(move |event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                // Value from memory (updated by `set_app_setting`), with no database query
                // and no `block_on` on the main thread on every window close.
                let settings = &app_handle.state::<AppState>().settings;
                if settings.close_to_tray.load(Ordering::Relaxed) {
                    api.prevent_close();
                    hide_to_tray(&app_handle, &main_window_clone);
                }
            }
            tauri::WindowEvent::Resized(size) => {
                super::window_layout::on_resized(&main_window_clone, *size);
                let minimized = main_window_clone.is_minimized().unwrap_or(false);
                window_activity::update(&app_handle, move |signals| signals.minimized = minimized);
            }
            tauri::WindowEvent::Focused(focused) => {
                let focused = *focused;
                let minimized = !focused && main_window_clone.is_minimized().unwrap_or(false);
                window_activity::update(&app_handle, move |signals| {
                    signals.focused = focused;
                    signals.minimized = minimized;
                    if focused {
                        signals.mark_shown();
                    }
                });
            }
            _ => {}
        });
    }

    Ok(())
}

#[cfg(test)]
#[path = "tray_test.rs"]
mod tests;
