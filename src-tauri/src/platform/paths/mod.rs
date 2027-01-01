//! OS standard user and app directory resolution façade.

#[cfg_attr(target_os = "windows", path = "windows.rs")]
#[cfg_attr(not(target_os = "windows"), path = "linux.rs")]
mod imp;
pub use imp::{
    REQUIRES_HANDLE_RELEASE_BEFORE_WRITE, app_dirs, default_downloads_dir, default_music_dir,
    default_pictures_dir, home_dir, log_dir, song_downloads_dir, system_sample_track_paths,
};

/// App identifier from `tauri.conf.json`: the app's data and cache directories.
pub(super) const APP_IDENTIFIER: &str = "com.auralune.player";
/// Directory the audio engine uses for AI models and the stem cache.
pub(super) const APP_DIR_NAME: &str = "auralune";
/// Folder for downloaded songs inside the music folder.
pub(super) const SONG_DOWNLOADS_DIR_NAME: &str = "Auralune";
