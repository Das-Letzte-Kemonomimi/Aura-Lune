//! Linux user and XDG directory resolution.

use super::{APP_DIR_NAME, APP_IDENTIFIER};
use std::path::PathBuf;

pub(super) const REQUIRES_HANDLE_RELEASE_BEFORE_WRITE: bool = false;

pub(super) fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

pub(super) fn app_dirs() -> Vec<PathBuf> {
    let home = home_dir();
    let xdg = |var: &str, fallback: &str| {
        std::env::var_os(var)
            .map(PathBuf::from)
            .or_else(|| home.as_ref().map(|h| h.join(fallback)))
    };
    [
        xdg("XDG_DATA_HOME", ".local/share"),
        xdg("XDG_CACHE_HOME", ".cache"),
        xdg("XDG_CONFIG_HOME", ".config"),
    ]
    .into_iter()
    .flatten()
    .flat_map(|base| [base.join(APP_IDENTIFIER), base.join(APP_DIR_NAME)])
    .collect()
}

pub(super) fn default_music_dir() -> Option<PathBuf> {
    std::env::var_os("XDG_MUSIC_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|h| h.join("Music")))
}

pub(super) fn default_downloads_dir() -> Option<PathBuf> {
    std::env::var_os("XDG_DOWNLOAD_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|h| h.join("Downloads")))
}

pub(super) fn default_pictures_dir() -> Option<PathBuf> {
    std::env::var_os("XDG_PICTURES_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|h| h.join("Pictures")))
}

pub(super) fn log_dir() -> Option<PathBuf> {
    std::env::var_os("XDG_DATA_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|h| h.join(".local/share")))
        .map(|base| base.join(APP_IDENTIFIER).join("logs"))
}

pub(super) fn system_sample_track_paths() -> &'static [&'static str] {
    &["/usr/share/auralune/Skrzydła Białe.flac"]
}
