//! Linux user and XDG directory resolution.

use super::{APP_DIR_NAME, APP_IDENTIFIER, SONG_DOWNLOADS_DIR_NAME};
use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// Whether GStreamer holds an exclusive/sharing-locked handle on the open audio file that must be
/// released (`State::Null`) before modifying tags or renaming the file.
pub const REQUIRES_HANDLE_RELEASE_BEFORE_WRITE: bool = false;

pub fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

/// The base directory that `value`, one of the `XDG_*_HOME` variables, names. The specification
/// says to ignore an empty or relative one, and so does Tauri when it picks the app's folders.
fn xdg_dir(value: Option<OsString>, home: Option<&Path>, fallback: &str) -> Option<PathBuf> {
    value
        .map(PathBuf::from)
        .filter(|dir| dir.is_absolute())
        .or_else(|| Some(home?.join(fallback)))
}

pub fn app_dirs() -> Vec<PathBuf> {
    let home = home_dir();
    [
        ("XDG_DATA_HOME", ".local/share"),
        ("XDG_CACHE_HOME", ".cache"),
        ("XDG_CONFIG_HOME", ".config"),
    ]
    .into_iter()
    .filter_map(|(var, fallback)| xdg_dir(std::env::var_os(var), home.as_deref(), fallback))
    .flat_map(|base| [base.join(APP_IDENTIFIER), base.join(APP_DIR_NAME)])
    .collect()
}

pub fn default_music_dir() -> Option<PathBuf> {
    UserDirs::read().get("XDG_MUSIC_DIR", "Music")
}

pub fn default_downloads_dir() -> Option<PathBuf> {
    UserDirs::read().get("XDG_DOWNLOAD_DIR", "Downloads")
}

pub fn default_pictures_dir() -> Option<PathBuf> {
    UserDirs::read().get("XDG_PICTURES_DIR", "Pictures")
}

/// Where downloaded songs go when the user chose no folder.
pub fn song_downloads_dir() -> Option<PathBuf> {
    UserDirs::read().song_downloads()
}

/// Where the desktop says the user's folders are.
struct UserDirs {
    home: Option<PathBuf>,
    /// The text of `user-dirs.dirs`, where desktops keep the names in the user's language.
    /// Flatpak puts a copy with the folders the app may use in the sandbox's config folder.
    config: String,
    env: fn(&str) -> Option<OsString>,
}

impl UserDirs {
    fn read() -> Self {
        let home = home_dir();
        let config_home = std::env::var_os("XDG_CONFIG_HOME");
        let config = xdg_dir(config_home, home.as_deref(), ".config")
            .and_then(|dir| std::fs::read_to_string(dir.join("user-dirs.dirs")).ok())
            .unwrap_or_default();
        Self {
            home,
            config,
            env: |key| std::env::var_os(key),
        }
    }

    fn env_dir(&self, key: &str) -> Option<PathBuf> {
        (self.env)(key).filter(|v| !v.is_empty()).map(PathBuf::from)
    }

    /// The folder that `key` names, or else the one called `english` in the home folder.
    fn get(&self, key: &str, english: &str) -> Option<PathBuf> {
        if let Some(dir) = self.env_dir(key) {
            return Some(dir);
        }
        let home = self.home.as_deref()?;
        Some(parse_user_dir(&self.config, key, home).unwrap_or_else(|| home.join(english)))
    }

    /// Earlier versions knew only the English name, so a folder they made stays in use.
    fn song_downloads(&self) -> Option<PathBuf> {
        let key = "XDG_MUSIC_DIR";
        let dir = self.get(key, "Music")?.join(SONG_DOWNLOADS_DIR_NAME);
        if self.env_dir(key).is_some() {
            return Some(dir);
        }
        let earlier = self
            .home
            .as_ref()?
            .join("Music")
            .join(SONG_DOWNLOADS_DIR_NAME);
        Some(if earlier.is_dir() { earlier } else { dir })
    }
}

/// Reads one folder from the text of `user-dirs.dirs`, whose lines look like
/// `XDG_MUSIC_DIR="$HOME/Muzyka"`. The last valid line counts. `None` when there is none, or when
/// it names the home folder itself, which means that the user has no such folder.
fn parse_user_dir(config: &str, key: &str, home: &Path) -> Option<PathBuf> {
    config
        .lines()
        .filter_map(|line| {
            let (name, value) = line.split_once('=')?;
            if name.trim() != key {
                return None;
            }
            user_dir_value(value.trim(), home)
        })
        .next_back()
        .filter(|dir| dir != home)
}

/// A quoted value: an absolute path, or one below `$HOME`.
fn user_dir_value(value: &str, home: &Path) -> Option<PathBuf> {
    let quoted = value.strip_prefix('"')?;
    let (below_home, rest) = match quoted.strip_prefix("$HOME") {
        Some(rest) => (true, rest),
        None => (false, quoted),
    };
    let mut path = String::new();
    let mut chars = rest.chars();
    loop {
        match chars.next()? {
            '"' => break,
            '\\' => path.push(chars.next()?),
            other => path.push(other),
        }
    }
    if below_home && path.is_empty() {
        return Some(home.to_path_buf());
    }
    if !path.starts_with('/') {
        return None;
    }
    if below_home {
        return Some(home.join(path.trim_start_matches('/')));
    }
    Some(PathBuf::from(path))
}

/// Directory of the rotating session and crash logs.
pub fn log_dir() -> Option<PathBuf> {
    let data_home = std::env::var_os("XDG_DATA_HOME");
    let base = xdg_dir(data_home, home_dir().as_deref(), ".local/share")?;
    Some(base.join(APP_IDENTIFIER).join("logs"))
}

/// Places of an installed sample track, looked at before the embedded one is extracted.
pub fn system_sample_track_paths() -> &'static [&'static str] {
    &["/usr/share/auralune/Skrzydła Białe.flac"]
}

#[cfg(test)]
#[path = "linux_test.rs"]
mod tests;
