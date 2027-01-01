//! Detection of a hardware (GPU) acceleration provider for ML inference, by name.

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub(crate) use linux::detect_acceleration_provider;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
pub(crate) use windows::detect_acceleration_provider;
