//! Desktop notifications (`notify-send` on Linux, WinRT Toast on Windows).

#[cfg_attr(target_os = "windows", path = "windows.rs")]
#[cfg_attr(not(target_os = "windows"), path = "linux.rs")]
mod imp;
pub use imp::show_notification;
