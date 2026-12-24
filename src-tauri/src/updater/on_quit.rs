//! Applying a downloaded Windows update when the app quits.
//!
//! The helper replaces the app after it has gone, without starting it again. An AppImage needs
//! none of this: it is replaced as soon as it is downloaded.

use super::InstallKind;
use audio_engine::sync::LockExt;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

/// Longer than the update helper can take.
const HELPER_TIME_LIMIT: Duration = Duration::from_secs(10 * 60);

/// The update that is downloaded and waits for the app to close.
pub struct PendingUpdate(Mutex<Option<InstallKind>>);

impl PendingUpdate {
    pub const fn new() -> Self {
        Self(Mutex::new(None))
    }

    /// A download of `kind` has finished.
    pub fn staged(&self, kind: InstallKind) {
        if matches!(
            kind,
            InstallKind::WindowsNsis | InstallKind::WindowsPortable
        ) {
            *self.0.lock_safe() = Some(kind);
        }
    }

    /// The restart helper has started and applies it.
    pub fn handed_over(&self) {
        *self.0.lock_safe() = None;
    }

    /// Whether quitting has something to apply.
    pub fn is_staged(&self) -> bool {
        self.0.lock_safe().is_some()
    }

    /// What quitting has to apply. Nothing while Windows ends the session, which would kill the
    /// helper halfway through, or while another download is rewriting the files.
    pub fn take_on_quit(&self, session_ending: bool, installing: bool) -> Option<InstallKind> {
        if session_ending || installing {
            return None;
        }
        self.0.lock_safe().take()
    }
}

impl Default for PendingUpdate {
    fn default() -> Self {
        Self::new()
    }
}

/// Whether the helper a quit started may still be at work, going by the `marker` written then.
/// The update files must stay while it is.
pub fn apply_may_be_running(marker: &Path) -> bool {
    std::fs::metadata(marker)
        .and_then(|meta| meta.modified())
        .is_ok_and(|written| {
            written
                .elapsed()
                .map_or(true, |age| age < HELPER_TIME_LIMIT)
        })
}
