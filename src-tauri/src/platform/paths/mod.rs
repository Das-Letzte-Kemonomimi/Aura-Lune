//! OS standard user and app directory resolution façade.

use std::path::PathBuf;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

/// App identifier from `tauri.conf.json`: the app's data and cache directories.
pub(super) const APP_IDENTIFIER: &str = "com.auralune.player";
/// Directory the audio engine uses for AI models and the stem cache.
pub(super) const APP_DIR_NAME: &str = "auralune";
/// Folder for downloaded songs inside the music folder.
pub(super) const SONG_DOWNLOADS_DIR_NAME: &str = "Auralune";

/// Whether GStreamer holds an exclusive/sharing-locked handle on the open audio file that must be
/// released (`State::Null`) before modifying tags or renaming the file.
pub const REQUIRES_HANDLE_RELEASE_BEFORE_WRITE: bool = imp::REQUIRES_HANDLE_RELEASE_BEFORE_WRITE;

pub fn home_dir() -> Option<PathBuf> {
    imp::home_dir()
}

pub fn app_dirs() -> Vec<PathBuf> {
    imp::app_dirs()
}

pub fn default_music_dir() -> Option<PathBuf> {
    imp::default_music_dir()
}

/// Where downloaded songs go when the user chose no folder.
pub fn song_downloads_dir() -> Option<PathBuf> {
    imp::song_downloads_dir()
}

pub fn default_downloads_dir() -> Option<PathBuf> {
    imp::default_downloads_dir()
}

pub fn default_pictures_dir() -> Option<PathBuf> {
    imp::default_pictures_dir()
}

/// Directory where Aura-Lune stores rotating session and crash logs.
pub fn log_dir() -> Option<PathBuf> {
    imp::log_dir()
}

/// System-installed sample track locations to probe before extracting the embedded sample.
pub fn system_sample_track_paths() -> &'static [&'static str] {
    imp::system_sample_track_paths()
}
