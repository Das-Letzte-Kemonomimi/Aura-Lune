//! Opens the main window in the size it was closed in.

use crate::AppState;
use domain::window::{MiniPlayerMemory, SavedWindow, WindowTracker};
use std::collections::HashMap;
use tauri::{LogicalSize, Manager, PhysicalSize, WebviewWindow};
use tracing::warn;

/// App setting with the [`SavedWindow`] as JSON. Written by the host only.
pub const WINDOW_SETTING_KEY: &str = "main_window";

/// Puts the saved size back while the window is still hidden, then follows its changes.
pub fn restore(app: &tauri::App, settings: &HashMap<String, String>) {
    let saved = settings
        .get(WINDOW_SETTING_KEY)
        .and_then(|value| SavedWindow::from_json(value));
    let mut opened = saved.unwrap_or_default();
    if let (Some(_), Some(window)) = (saved, app.get_webview_window("main")) {
        if let Some(available) = available_size(&window) {
            opened = opened.fit_into(available);
        }
        if let Err(e) = apply(app, &window, opened) {
            warn!("Failed to restore the window size: {e}");
        }
    }
    app.manage(WindowTracker::new(opened));
}

fn apply(app: &tauri::App, window: &WebviewWindow, saved: SavedWindow) -> tauri::Result<()> {
    window.set_size(LogicalSize::new(saved.width, saved.height))?;
    // The configured centring used the default size.
    if app.config().app.windows.iter().any(|w| w.center) {
        window.center()?;
    }
    // Last, because setting a size ends the maximized state.
    if saved.maximized {
        window.maximize()?;
    }
    Ok(())
}

/// Room for the window's content on its screen, in logical pixels.
fn available_size(window: &WebviewWindow) -> Option<(u32, u32)> {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())?;
    let (outer, inner) = (window.outer_size().ok()?, window.inner_size().ok()?);
    let area = monitor.work_area().size;
    let content = PhysicalSize::new(
        area.width
            .saturating_sub(outer.width.saturating_sub(inner.width)),
        area.height
            .saturating_sub(outer.height.saturating_sub(inner.height)),
    );
    // Rounded down, so the window never ends up a pixel too large.
    let size = content.to_logical::<f64>(monitor.scale_factor());
    Some((size.width as u32, size.height as u32))
}

/// Follows a resize of the main window. The mini player's size is not the window's own.
pub fn on_resized(window: &WebviewWindow, size: PhysicalSize<u32>) {
    let (Some(tracker), Some(mini)) = (
        window.try_state::<WindowTracker>(),
        window.try_state::<MiniPlayerMemory>(),
    ) else {
        return;
    };
    if mini.held().is_some() || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let size = size.to_logical::<u32>(window.scale_factor().unwrap_or(1.0));
    tracker.resized(
        (size.width, size.height),
        window.is_maximized().unwrap_or(false),
    );
}

fn current(app: &tauri::AppHandle) -> Option<SavedWindow> {
    let mut saved = app.try_state::<WindowTracker>()?.current();
    // The mini player had to leave the maximized state, which comes back when it closes.
    if let Some(layout) = app
        .try_state::<MiniPlayerMemory>()
        .and_then(|mini| mini.held())
    {
        saved.maximized = layout.maximized;
    }
    Some(saved)
}

/// Saves the size when the window goes to the tray: the computer may be shut down without a quit.
pub fn save_in_background(app: &tauri::AppHandle, state: &AppState) {
    let Some(saved) = current(app) else {
        return;
    };
    let db = state.db.clone();
    state.rt.spawn(async move {
        if let Err(e) = db
            .set_app_setting(WINDOW_SETTING_KEY, &saved.to_json())
            .await
        {
            warn!("Failed to save the window size: {e}");
        }
    });
}

/// Saves the size on quit, before the process ends.
pub fn save_sync(app: &tauri::AppHandle, state: &AppState) {
    let Some(saved) = current(app) else {
        return;
    };
    if let Err(e) = state.rt.block_on(
        state
            .db
            .set_app_setting(WINDOW_SETTING_KEY, &saved.to_json()),
    ) {
        warn!("Failed to save the window size on quit: {e}");
    }
}
