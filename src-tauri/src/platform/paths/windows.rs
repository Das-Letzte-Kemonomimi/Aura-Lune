//! Windows user directories (`USERPROFILE`, `LOCALAPPDATA`/`APPDATA`, Known Folders).

use super::{APP_DIR_NAME, APP_IDENTIFIER, SONG_DOWNLOADS_DIR_NAME};
use std::path::PathBuf;
use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::UI::Shell::{
    FOLDERID_Downloads, FOLDERID_Music, FOLDERID_Pictures, KF_FLAG_DEFAULT, SHGetKnownFolderPath,
};
use windows::core::GUID;

/// Whether GStreamer holds an exclusive/sharing-locked handle on the open audio file that must be
/// released (`State::Null`) before modifying tags or renaming the file.
pub const REQUIRES_HANDLE_RELEASE_BEFORE_WRITE: bool = true;

pub fn home_dir() -> Option<PathBuf> {
    if let Some(profile) = std::env::var_os("USERPROFILE").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(profile));
    }
    let drive = std::env::var_os("HOMEDRIVE")?;
    let path = std::env::var_os("HOMEPATH")?;
    let mut joined = drive;
    joined.push(path);
    Some(PathBuf::from(joined))
}

pub fn app_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    for var in ["LOCALAPPDATA", "APPDATA"] {
        if let Some(base) = std::env::var_os(var).filter(|v| !v.is_empty()) {
            let base = PathBuf::from(base);
            for name in [APP_IDENTIFIER, APP_DIR_NAME] {
                let candidate = base.join(name);
                if !dirs.contains(&candidate) {
                    dirs.push(candidate);
                }
            }
        }
    }
    dirs
}

fn known_folder(id: &GUID) -> Option<PathBuf> {
    // SAFETY: `SHGetKnownFolderPath` allocates a wide string freed via `CoTaskMemFree`.
    let raw = unsafe { SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None) }.ok()?;
    let path = unsafe { raw.to_string() }.ok();
    unsafe { CoTaskMemFree(Some(raw.0 as *const _)) };
    path.filter(|s| !s.is_empty()).map(PathBuf::from)
}

pub fn default_music_dir() -> Option<PathBuf> {
    known_folder(&FOLDERID_Music).or_else(|| home_dir().map(|h| h.join("Music")))
}

/// Where downloaded songs go when the user chose no folder.
pub fn song_downloads_dir() -> Option<PathBuf> {
    default_music_dir().map(|music| music.join(SONG_DOWNLOADS_DIR_NAME))
}

pub fn default_downloads_dir() -> Option<PathBuf> {
    known_folder(&FOLDERID_Downloads).or_else(|| home_dir().map(|h| h.join("Downloads")))
}

pub fn default_pictures_dir() -> Option<PathBuf> {
    known_folder(&FOLDERID_Pictures).or_else(|| home_dir().map(|h| h.join("Pictures")))
}

/// Directory of the rotating session and crash logs.
pub fn log_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .filter(|v| !v.is_empty())
        .or_else(|| std::env::var_os("APPDATA").filter(|v| !v.is_empty()))
        .map(|base| PathBuf::from(base).join(APP_IDENTIFIER).join("logs"))
}

/// Places of an installed sample track, looked at before the embedded one is extracted.
pub fn system_sample_track_paths() -> &'static [&'static str] {
    &[]
}
