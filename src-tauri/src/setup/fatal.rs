//! Fatal start-up error message (before the app window exists).

/// Logs the error and shows a platform error dialog when available.
pub fn report_fatal_startup_error(message: &str) {
    crate::platform::dialogs::report_fatal_startup_error(message);
}
