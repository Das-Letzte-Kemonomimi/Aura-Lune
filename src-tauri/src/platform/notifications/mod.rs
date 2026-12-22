//! Desktop notification façade (`notify-send` on Linux, WinRT Toast on Windows).

use crate::commands::error::CommandError;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

/// Shows a native desktop notification (best-effort; callers check user preferences first).
pub async fn show_notification(
    title: String,
    body: String,
    icon: Option<String>,
) -> Result<(), CommandError> {
    imp::show_notification(title, body, icon).await
}
