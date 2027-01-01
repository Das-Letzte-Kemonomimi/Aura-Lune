//! Default browser detection for the YouTube cookie import (XDG on Linux, the registry on Windows).

use crate::commands::error::CommandError;
use std::path::{Path, PathBuf};

#[cfg_attr(target_os = "windows", path = "windows.rs")]
#[cfg_attr(not(target_os = "windows"), path = "linux.rs")]
mod imp;

/// A browser yt-dlp can read cookies from.
struct Browser {
    /// Part of the name of its desktop entry, program or Windows `ProgId`.
    name: &'static str,
    /// What yt-dlp calls it. The forks of Firefox are read like Firefox.
    target: &'static str,
    /// Its profiles below the home folder where yt-dlp looks by itself. `None`: it never does.
    usual_dir: Option<&'static str>,
    /// Other places below the home folder (Flatpak, Snap), which yt-dlp has to be told.
    other_dirs: &'static [&'static str],
    /// Its folder below `%APPDATA%`, when yt-dlp has to be told.
    windows_dir: Option<&'static str>,
}

impl Browser {
    const fn plain(name: &'static str) -> Self {
        Self {
            name,
            target: name,
            usual_dir: None,
            other_dirs: &[],
            windows_dir: None,
        }
    }

    fn target_in(&self, profiles: Option<PathBuf>) -> String {
        match profiles {
            Some(dir) => format!("{}:{}", self.target, dir.display()),
            None => self.target.to_string(),
        }
    }
}

const BROWSERS: [Browser; 11] = [
    Browser {
        target: "firefox",
        other_dirs: &[
            ".librewolf",
            ".var/app/io.gitlab.librewolf-community/.librewolf",
        ],
        windows_dir: Some("librewolf"),
        ..Browser::plain("librewolf")
    },
    Browser {
        target: "firefox",
        other_dirs: &[
            ".zen",
            ".var/app/app.zen_browser.zen/.zen",
            ".var/app/app.zen_browser.zen/config/zen",
        ],
        windows_dir: Some("zen"),
        ..Browser::plain("zen")
    },
    Browser {
        target: "firefox",
        other_dirs: &[".floorp", ".var/app/one.ablaze.floorp/.floorp"],
        windows_dir: Some("Floorp"),
        ..Browser::plain("floorp")
    },
    Browser {
        usual_dir: Some(".mozilla/firefox"),
        other_dirs: &[
            ".var/app/org.mozilla.firefox/.mozilla/firefox",
            "snap/firefox/common/.mozilla/firefox",
        ],
        ..Browser::plain("firefox")
    },
    Browser {
        usual_dir: Some(".config/BraveSoftware/Brave-Browser"),
        other_dirs: &[".var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser"],
        ..Browser::plain("brave")
    },
    Browser::plain("vivaldi"),
    Browser::plain("edge"),
    Browser::plain("opera"),
    Browser {
        usual_dir: Some(".config/chromium"),
        other_dirs: &[".var/app/org.chromium.Chromium/config/chromium"],
        ..Browser::plain("chromium")
    },
    Browser {
        usual_dir: Some(".config/google-chrome"),
        other_dirs: &[".var/app/com.google.Chrome/config/google-chrome"],
        ..Browser::plain("chrome")
    },
    Browser::plain("whale"),
];

/// Maps an XDG `.desktop` ID or a browser binary (`/usr/bin/chromium`) to a
/// `yt-dlp --cookies-from-browser` target.
pub fn map_desktop_entry_to_ytdlp_browser_with_home(
    desktop_or_bin: &str,
    home_dir: Option<&Path>,
) -> Option<String> {
    let raw = desktop_or_bin.trim();
    let file_name = Path::new(raw).file_name().and_then(|name| name.to_str());
    let token = file_name.unwrap_or(raw).trim().to_ascii_lowercase();
    let id = token.strip_suffix(".desktop").unwrap_or(&token);

    let browser = BROWSERS.iter().find(|browser| match browser.name {
        // A short name, which could be part of another one.
        "zen" => {
            id == "zen"
                || id.starts_with("zen-")
                || id.contains("zen_browser")
                || id.contains("zen-browser")
        }
        name => id.contains(name),
    })?;
    let existing = |dir: &str| {
        home_dir
            .map(|home| home.join(dir))
            .filter(|dir| dir.is_dir())
    };
    if browser.usual_dir.and_then(existing).is_some() {
        return Some(browser.target.to_string());
    }
    Some(browser.target_in(browser.other_dirs.iter().find_map(|dir| existing(dir))))
}

/// Maps a Windows `UserChoice\ProgId` registry value (e.g. `ChromeHTML`, `FirefoxURL-...`,
/// `MSEdgeHTM`, `BraveHTML`) to a `yt-dlp --cookies-from-browser` target.
pub fn map_windows_progid_to_ytdlp_browser(
    prog_id: &str,
    appdata: Option<&Path>,
) -> Option<String> {
    let id = prog_id.to_ascii_lowercase();
    let browser = BROWSERS.iter().find(|browser| id.contains(browser.name))?;
    let profiles = appdata
        .zip(browser.windows_dir)
        .map(|(appdata, dir)| appdata.join(dir))
        .filter(|dir| dir.is_dir());
    Some(browser.target_in(profiles))
}

/// Detects the user's default browser as a `yt-dlp --cookies-from-browser` target.
pub fn detect_default_browser_target() -> Result<String, CommandError> {
    let Some(name) = imp::default_browser() else {
        return Err(CommandError::validation(
            "Could not detect a supported default browser automatically. Sign in in your browser and paste your Cookie header under Advanced below.",
        ));
    };
    imp::ytdlp_target(&name).ok_or_else(|| {
        CommandError::validation(format!(
            "Default browser '{name}' cannot be auto-imported. Sign in in your browser and paste your Cookie header under Advanced below."
        ))
    })
}
