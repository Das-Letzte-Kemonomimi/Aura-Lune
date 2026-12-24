//! How much of the main window anyone can see, so that live updates and visuals can rest.
//!
//! Every signal (tray, focus, minimize, compositor) goes through [`update`], which works out one
//! [`WindowActivity`] and reports it with [`WINDOW_ACTIVITY_EVENT`]. Playback never depends on it.

use crate::AppState;
use audio_engine::sync::LockExt;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tracing::{debug, warn};

/// Event with the new [`WindowActivity`] of the main window: `"active"`, `"background"` or `"hidden"`.
pub const WINDOW_ACTIVITY_EVENT: &str = "auralune://window-activity";

/// The window has to be out of focus this long to count as in the background, so a focus that
/// only passes by (a menu, focus following the mouse) changes nothing.
pub const BACKGROUND_DELAY: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WindowActivity {
    /// In use, or meant to be watched from a distance.
    #[default]
    Active,
    /// On screen while the user works in another window.
    Background,
    /// Nobody can see it: in the tray, minimized or on another workspace.
    Hidden,
}

/// What is known about the main window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowSignals {
    pub in_tray: bool,
    pub minimized: bool,
    /// The compositor does not show the window. Not every desktop reports this.
    pub obscured: bool,
    pub focused: bool,
    /// Keep full speed without focus, as for the big screen on a second monitor.
    pub full_speed: bool,
}

impl Default for WindowSignals {
    fn default() -> Self {
        Self {
            in_tray: false,
            minimized: false,
            obscured: false,
            focused: true,
            full_speed: false,
        }
    }
}

impl WindowSignals {
    /// The window was opened or got the focus, so it can be seen. Clears what an earlier hide may
    /// have left behind; the compositor speaks up again when it is wrong.
    pub fn mark_shown(&mut self) {
        self.in_tray = false;
        self.minimized = false;
        self.obscured = false;
    }

    pub fn activity(&self) -> WindowActivity {
        if self.in_tray || self.minimized || self.obscured {
            WindowActivity::Hidden
        } else if self.focused || self.full_speed {
            WindowActivity::Active
        } else {
            WindowActivity::Background
        }
    }
}

/// What to do after the signals changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Transition {
    None,
    /// The activity changed.
    Now(WindowActivity),
    /// Call [`WindowActivityState::settle`] with this ticket after [`BACKGROUND_DELAY`].
    Later(u64),
}

#[derive(Default)]
struct Inner {
    signals: WindowSignals,
    activity: WindowActivity,
    /// The ticket of the latest change. An older one no longer counts.
    ticket: u64,
}

/// The activity of the main window, kept in `AppState`.
#[derive(Default)]
pub struct WindowActivityState(Mutex<Inner>);

impl WindowActivityState {
    pub fn current(&self) -> WindowActivity {
        self.0.lock_safe().activity
    }

    /// Changes the signals. Only going from active to the background waits.
    pub fn change(&self, edit: impl FnOnce(&mut WindowSignals)) -> Transition {
        let mut inner = self.0.lock_safe();
        let before = inner.signals;
        edit(&mut inner.signals);
        if inner.signals == before {
            return Transition::None;
        }
        inner.ticket += 1;
        let next = inner.signals.activity();
        if next == inner.activity {
            return Transition::None;
        }
        if inner.activity == WindowActivity::Active && next == WindowActivity::Background {
            return Transition::Later(inner.ticket);
        }
        inner.activity = next;
        Transition::Now(next)
    }

    /// Ends the wait of [`Transition::Later`]. `None` when something changed in the meantime.
    pub fn settle(&self, ticket: u64) -> Option<WindowActivity> {
        let mut inner = self.0.lock_safe();
        if inner.ticket != ticket {
            return None;
        }
        inner.activity = inner.signals.activity();
        Some(inner.activity)
    }
}

/// Changes what is known about the main window and reports the activity when it changed.
/// Runs on the main thread, so that the events keep the order of the changes.
pub fn update(app: &AppHandle, edit: impl FnOnce(&mut WindowSignals) + Send + 'static) {
    let handle = app.clone();
    let scheduled = app.run_on_main_thread(move || {
        let Some(state) = handle.try_state::<AppState>() else {
            return;
        };
        match state.window_activity.change(edit) {
            Transition::None => {}
            Transition::Now(activity) => report(&handle, activity),
            Transition::Later(ticket) => settle_later(&handle, &state, ticket),
        }
    });
    if let Err(e) = scheduled {
        warn!("Failed to update the window activity: {e}");
    }
}

fn settle_later(app: &AppHandle, state: &AppState, ticket: u64) {
    let app = app.clone();
    state.rt.spawn(async move {
        tokio::time::sleep(BACKGROUND_DELAY).await;
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let state = handle.state::<AppState>();
            if let Some(activity) = state.window_activity.settle(ticket) {
                report(&handle, activity);
            }
        });
    });
}

fn report(app: &AppHandle, activity: WindowActivity) {
    debug!("Window activity: {activity:?}");
    app.state::<AppState>()
        .engine
        .set_visual_frames_slow(activity == WindowActivity::Background);
    if let Err(e) = app.emit(WINDOW_ACTIVITY_EVENT, activity) {
        warn!("Failed to report the window activity: {e}");
    }
}

/// Reads the focus once the window had time to get it. A window that opens without the focus
/// never sends an event about losing it.
pub fn check_focus_later(app: &AppHandle, state: &AppState) {
    let app = app.clone();
    state.rt.spawn(async move {
        tokio::time::sleep(BACKGROUND_DELAY).await;
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(window) = handle.get_webview_window("main") {
                let focused = window.is_focused().unwrap_or(true);
                update(&handle, move |signals| signals.focused = focused);
            }
        });
    });
}

/// Starts following whether the compositor shows the window.
pub fn watch_compositor(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    crate::platform::env::watch_window_obscured(window, move |obscured| {
        update(&app, move |signals| signals.obscured = obscured);
    });
}
