//! OS desktop identity sync (hicolor icons and `.desktop` entries on Linux; no-op on Windows).

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

pub fn sync_os_desktop_identity(icon_bytes: &[u8]) {
    imp::sync_os_desktop_identity(icon_bytes);
}
