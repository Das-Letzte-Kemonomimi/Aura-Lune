//! Hardware (GPU) acceleration detection façade.

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

/// Detects an available hardware (GPU) acceleration provider for ML inference.
pub fn detect_acceleration_provider() -> (bool, String) {
    imp::detect_acceleration_provider()
}
