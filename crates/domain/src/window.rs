//! The main window's layout, remembered while the mini player takes the window over.

use std::sync::Mutex;

/// Window size the app opens with, in logical pixels. Used when nothing was remembered.
/// Matches `tauri.conf.json` and, on Windows, `tauri.windows.conf.json`.
pub const DEFAULT_WINDOW_SIZE: (u32, u32) = if cfg!(windows) {
    (1200, 820)
} else {
    (1080, 760)
};

/// Where the main window was before it became the mini player.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowLayout {
    /// Outer size in physical pixels, as it was while not maximized.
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
        let mut held = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if held.is_some() {
            return false;
        }
        *held = Some(layout);
        true
    }

    /// Hands the remembered layout back and forgets it.
    pub fn take(&self) -> Option<WindowLayout> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
    }
}
