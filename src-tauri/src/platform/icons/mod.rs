//! OS desktop identity sync (hicolor icons and `.desktop` entries on Linux; no-op on Windows).

#[cfg_attr(target_os = "windows", path = "windows.rs")]
#[cfg_attr(not(target_os = "windows"), path = "linux.rs")]
mod imp;
pub use imp::sync_os_desktop_identity;
