//! The main window's layout, remembered between sessions and while the mini player takes the
//! window over.

use serde::{Deserialize, Serialize};
use std::sync::{Mutex, MutexGuard, PoisonError};

/// Window size the app opens with, in logical pixels. Used when nothing was remembered.
/// Matches `tauri.conf.json` and, on Windows, `tauri.windows.conf.json`.
pub const DEFAULT_WINDOW_SIZE: (u32, u32) = if cfg!(windows) {
    (1200, 820)
} else {
    (1080, 760)
};

/// Smallest size of the main window, in logical pixels. Matches `minWidth` and `minHeight` in
/// `tauri.conf.json`.
pub const MIN_WINDOW_SIZE: (u32, u32) = (880, 560);

/// How the main window was left, kept for the next start.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavedWindow {
    /// Content size in logical pixels, as it was while not maximized.
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

impl Default for SavedWindow {
    fn default() -> Self {
        let (width, height) = DEFAULT_WINDOW_SIZE;
        Self {
            width,
            height,
            maximized: false,
        }
    }
}

impl SavedWindow {
    /// Reads a saved value. Anything unreadable counts as nothing saved.
    pub fn from_json(value: &str) -> Option<Self> {
        serde_json::from_str(value).ok()
    }

    pub fn to_json(&self) -> String {
        serde_json::json!(self).to_string()
    }

    /// Shrinks the window to the screen it opens on, which may be smaller than the last one, but
    /// never below the smallest size.
    pub fn fit_into(self, (width, height): (u32, u32)) -> Self {
        Self {
            width: self.width.min(width).max(MIN_WINDOW_SIZE.0),
            height: self.height.min(height).max(MIN_WINDOW_SIZE.1),
            ..self
        }
    }
}

/// Follows the main window's size, so it can be saved when the window itself is already gone.
#[derive(Debug)]
pub struct WindowTracker(Mutex<SavedWindow>);

impl WindowTracker {
    pub fn new(opened: SavedWindow) -> Self {
        Self(Mutex::new(opened))
    }

    /// Takes in a resize. A maximized window keeps the size it goes back to, and a size below the
    /// smallest one is a minimized window, not a choice.
    pub fn resized(&self, (width, height): (u32, u32), maximized: bool) {
        if width < MIN_WINDOW_SIZE.0 || height < MIN_WINDOW_SIZE.1 {
            return;
        }
        let mut window = self.lock();
        window.maximized = maximized;
        if !maximized {
            window.width = width;
            window.height = height;
        }
    }

    pub fn current(&self) -> SavedWindow {
        *self.lock()
    }

    fn lock(&self) -> MutexGuard<'_, SavedWindow> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Where the main window was before it became the mini player.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowLayout {
    /// Content size in physical pixels, as it was while not maximized.
    pub width: u32,
    pub height: u32,
    /// Outer position in physical pixels; `None` where the platform does not report it (Wayland).
    pub position: Option<(i32, i32)>,
    /// Whether the window was maximized when the mini player started.
    pub maximized: bool,
}

/// Holds the [`WindowLayout`] for the length of one mini player session.
#[derive(Debug, Default)]
pub struct MiniPlayerMemory(Mutex<Option<WindowLayout>>);

impl MiniPlayerMemory {
    /// Remembers `layout` unless one is already held. Returns `false` when it was kept out: a
    /// repeated "enter" would otherwise capture the mini window and lose the real one.
    pub fn remember(&self, layout: WindowLayout) -> bool {
        let mut held = self.lock();
        if held.is_some() {
            return false;
        }
        *held = Some(layout);
        true
    }

    /// Hands the remembered layout back and forgets it.
    pub fn take(&self) -> Option<WindowLayout> {
        self.lock().take()
    }

    /// The remembered layout while the mini player is open.
    pub fn held(&self) -> Option<WindowLayout> {
        *self.lock()
    }

    fn lock(&self) -> MutexGuard<'_, Option<WindowLayout>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
