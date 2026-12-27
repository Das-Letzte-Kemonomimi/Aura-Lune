//! System tray setup and main window event handling.

use super::window_activity::{self, WindowSignals};
use crate::AppState;
use audio_engine::sync::RwLockExt;
use std::sync::atomic::Ordering;
use tauri::Manager;

pub const TRAY_ID: &str = "main_tray";

fn load_tray_icon<'a>(app: &'a tauri::AppHandle, style: &str) -> Option<tauri::image::Image<'a>> {
    let bytes = crate::commands::system_icons::app_icon_bytes(style);
    match tauri::image::Image::from_bytes(bytes) {
        Ok(icon) => Some(icon),
        Err(e) => {
            tracing::warn!("Failed to decode tray icon for style '{style}': {e}");
            app.default_window_icon().cloned()
        }
    }
}

/// Builds and registers the system tray icon and menu if it does not already exist.
fn create_tray_icon(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    if app.tray_by_id(TRAY_ID).is_some() {
        return Ok(());
    }

    // System tray initialisation on the Linux desktop
    let show_i =
        tauri::menu::MenuItem::with_id(app, "tray_show", "🌸 Show Auralune", true, None::<&str>)?;
    let play_i = tauri::menu::MenuItem::with_id(
        app,
        "tray_play_pause",
        "⏯️ Play / Pause",
        true,
        None::<&str>,
    )?;
    let next_i =
        tauri::menu::MenuItem::with_id(app, "tray_next", "⏭️ Next Track", true, None::<&str>)?;
    let prev_i =
        tauri::menu::MenuItem::with_id(app, "tray_prev", "⏮️ Previous Track", true, None::<&str>)?;
    let quit_i = tauri::menu::MenuItem::with_id(app, "tray_quit", "🚪 Quit", true, None::<&str>)?;
    let tray_menu =
        tauri::menu::Menu::with_items(app, &[&show_i, &play_i, &next_i, &prev_i, &quit_i])?;

    let icon_style = app
        .state::<AppState>()
        .settings
        .icon_style
        .read_safe()
        .clone();

    if let Some(tray_icon) = load_tray_icon(app, &icon_style) {
        let mut builder = tauri::tray::TrayIconBuilder::with_id(TRAY_ID);
        // The panel reads the icon from a file. The sandbox's runtime directory is private,
        // but the app's cache directory has the same path on the host.
        if crate::platform::env::is_flatpak() {
            builder = builder.temp_dir_path(app.path().app_cache_dir()?.join("tray"));
        }
        builder
            .icon(tray_icon)
            .tooltip("Auralune — Kitsune Music Player")
            .menu(&tray_menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, event| match event.id.as_ref() {
                "tray_show" => {
                    show_main_window(app);
                }
                "tray_play_pause" => {
                    // The same paths as the UI commands: MPRIS, Discord and the queue save stay consistent,
                    // and the UI gets the new status from the playback ticker event.
                    // Dispatched via spawn_blocking because micro-fades sleep briefly off the GTK thread.
                    let state = app.state::<AppState>().inner().clone();
                    state.rt.clone().spawn_blocking(move || {
                        let result = crate::commands::playback::play_pause_internal(&state);
                        if let Err(e) = result {
                            tracing::warn!("Tray: play/pause failed: {}", e);
                        }
                    });
                }
                "tray_next" => {
                    let state = app.state::<AppState>().inner().clone();
                    state.rt.clone().spawn_blocking(move || {
                        if let Err(e) = crate::commands::queue::play_next_internal(&state) {
                            tracing::warn!("Tray: next track failed: {}", e);
                        }
                    });
                }
                "tray_prev" => {
                    let state = app.state::<AppState>().inner().clone();
                    state.rt.clone().spawn_blocking(move || {
                        if let Err(e) = crate::commands::queue::play_previous_internal(&state) {
                            tracing::warn!("Tray: previous track failed: {}", e);
                        }
                    });
                }
                "tray_quit" => {
                    // Clean-up (ticker, Waybar, IPC) is done by `shutdown::on_exit`.
                    app.exit(0);
                }
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let tauri::tray::TrayIconEvent::Click {
                    button: tauri::tray::MouseButton::Left,
                    button_state: tauri::tray::MouseButtonState::Up,
                    ..
                } = event
                {
                    let app = tray.app_handle();
                    if let Some(window) = app.get_webview_window("main") {
                        let visible = window.is_visible().unwrap_or(false);
                        let minimized = window.is_minimized().unwrap_or(false);
                        if click_hides_window(visible, minimized) {
                            let _ = window.hide();
                            let state = app.state::<AppState>();
                            window_activity::update(app, |signals| signals.in_tray = true);
                            super::window_layout::save_in_background(app, &state);
                        } else {
                            show_main_window(app);
                        }
                    }
                }
            })
            .build(app)?;
    }

    Ok(())
}

/// Whether a click on the tray icon hides the window; otherwise it brings the window back.
/// Windows still reports a minimized window as visible.
fn click_hides_window(visible: bool, minimized: bool) -> bool {
    visible && !minimized
}

/// Brings the main window to the front, also from the tray or the taskbar.
pub fn show_main_window(app: &tauri::AppHandle) {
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
pub fn update_tray_icon(app: &tauri::AppHandle, style: &str) {
    let app_handle = app.clone();
    let style = crate::commands::system_icons::normalize_icon_style(style).to_string();
    if let Err(e) = app.run_on_main_thread(move || {
        if let Some(tray) = app_handle.tray_by_id(TRAY_ID)
            && let Some(icon) = load_tray_icon(&app_handle, &style)
            && let Err(e) = tray.set_icon(Some(icon))
        {
            tracing::warn!("Failed to update system tray icon: {e}");
        }
    }) {
        tracing::warn!("Failed to schedule tray icon update on main thread: {e}");
    }
}

/// Creates or removes the system tray icon on the main thread when `close_to_tray` changes.
pub fn sync_tray_visibility(app: &tauri::AppHandle, enabled: bool) {
    let app_handle = app.clone();
    if let Err(e) = app.run_on_main_thread(move || {
        if enabled {
            if let Err(e) = create_tray_icon(&app_handle) {
                tracing::warn!("Failed to create system tray icon: {e}");
            }
        } else {
            let _ = app_handle.remove_tray_by_id(TRAY_ID);
        }
    }) {
        tracing::warn!("Failed to schedule tray visibility sync on main thread: {e}");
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
        tracing::warn!("Failed to initialize system tray icon: {e}");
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
                let state = app_handle.state::<AppState>();
                if state.settings.close_to_tray.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = main_window_clone.hide();
                    window_activity::update(&app_handle, |signals| signals.in_tray = true);
                    super::window_layout::save_in_background(&app_handle, &state);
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
