//! Platform audio sink selection.

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub(super) use linux::{active_output_device, build_audio_sink, stream_volume, target_property};

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
pub(super) use windows::{active_output_device, build_audio_sink, stream_volume, target_property};
