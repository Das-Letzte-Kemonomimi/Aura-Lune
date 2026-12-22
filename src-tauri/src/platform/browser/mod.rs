//! Default browser detection façade for YouTube cookie import (XDG on Linux, Registry on Windows).

use crate::commands::error::CommandError;
use std::path::{Path, PathBuf};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

/// Maps an XDG `.desktop` ID or browser binary name to a `yt-dlp --cookies-from-browser` target.
pub fn map_desktop_entry_to_ytdlp_browser(desktop_or_bin: &str) -> Option<String> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    map_desktop_entry_to_ytdlp_browser_with_home(desktop_or_bin, home.as_deref())
}

fn first_existing_dir(home_dir: Option<&Path>, rel_candidates: &[&str]) -> Option<PathBuf> {
    let home = home_dir?;
    rel_candidates
        .iter()
        .map(|rel| home.join(rel))
        .find(|path| path.is_dir())
}

/// Pure variant of [`map_desktop_entry_to_ytdlp_browser`] that accepts an explicit `$HOME` path.
pub fn map_desktop_entry_to_ytdlp_browser_with_home(
    desktop_or_bin: &str,
    home_dir: Option<&Path>,
) -> Option<String> {
    let raw = desktop_or_bin.trim();
    if raw.is_empty() {
        return None;
    }
    // Support full paths like `/usr/bin/chromium` as well as `.desktop` IDs.
    let token = Path::new(raw)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(raw)
        .trim()
        .to_ascii_lowercase();
    let id = token.strip_suffix(".desktop").unwrap_or(&token);

    if id.contains("librewolf") {
        if let Some(dir) = first_existing_dir(
            home_dir,
            &[
                ".librewolf",
                ".var/app/io.gitlab.librewolf-community/.librewolf",
            ],
        ) {
            return Some(format!("firefox:{}", dir.display()));
        }
        return Some("firefox".to_string());
    }
    if id == "zen"
        || id.starts_with("zen-")
        || id.contains("zen_browser")
        || id.contains("zen-browser")
    {
        if let Some(dir) = first_existing_dir(
            home_dir,
            &[
                ".zen",
                ".var/app/app.zen_browser.zen/.zen",
                ".var/app/app.zen_browser.zen/config/zen",
            ],
        ) {
            return Some(format!("firefox:{}", dir.display()));
        }
        return Some("firefox".to_string());
    }
    if id.contains("floorp") {
        if let Some(dir) =
            first_existing_dir(home_dir, &[".floorp", ".var/app/one.ablaze.floorp/.floorp"])
        {
            return Some(format!("firefox:{}", dir.display()));
        }
        return Some("firefox".to_string());
    }
    if id.contains("firefox") {
        if !home_dir.is_some_and(|h| h.join(".mozilla/firefox").is_dir()) {
            if let Some(dir) = first_existing_dir(
                home_dir,
                &[
                    ".var/app/org.mozilla.firefox/.mozilla/firefox",
                    "snap/firefox/common/.mozilla/firefox",
                ],
            ) {
                return Some(format!("firefox:{}", dir.display()));
            }
        }
        return Some("firefox".to_string());
    }
    if id.contains("brave") {
        if let Some(dir) = first_existing_dir(
            home_dir,
            &[".var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser"],
        ) {
            if !home_dir.is_some_and(|h| h.join(".config/BraveSoftware/Brave-Browser").is_dir()) {
                return Some(format!("brave:{}", dir.display()));
            }
        }
        return Some("brave".to_string());
    }
    if id.contains("vivaldi") {
        return Some("vivaldi".to_string());
    }
    if id.contains("edge") {
        return Some("edge".to_string());
    }
    if id.contains("opera") {
        return Some("opera".to_string());
    }
    if id.contains("chromium") {
        if let Some(dir) = first_existing_dir(
            home_dir,
            &[".var/app/org.chromium.Chromium/config/chromium"],
        ) {
            if !home_dir.is_some_and(|h| h.join(".config/chromium").is_dir()) {
                return Some(format!("chromium:{}", dir.display()));
            }
        }
        return Some("chromium".to_string());
    }
    if id.contains("chrome") {
        if let Some(dir) = first_existing_dir(
            home_dir,
            &[".var/app/com.google.Chrome/config/google-chrome"],
        ) {
            if !home_dir.is_some_and(|h| h.join(".config/google-chrome").is_dir()) {
                return Some(format!("chrome:{}", dir.display()));
            }
        }
        return Some("chrome".to_string());
    }
    if id.contains("whale") {
        return Some("whale".to_string());
    }
    None
}

/// Maps a Windows `UserChoice\ProgId` registry value (e.g. `ChromeHTML`, `FirefoxURL-...`,
/// `MSEdgeHTM`, `BraveHTML`) to a `yt-dlp --cookies-from-browser` target.
pub fn map_windows_progid_to_ytdlp_browser(
    prog_id: &str,
    appdata: Option<&Path>,
) -> Option<String> {
    let lower = prog_id.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return None;
    }
    if lower.contains("librewolf") {
        if let Some(dir) = appdata.map(|a| a.join("librewolf")).filter(|p| p.is_dir()) {
            return Some(format!("firefox:{}", dir.display()));
        }
        return Some("firefox".to_string());
    }
    if lower.contains("zen") {
        if let Some(dir) = appdata.map(|a| a.join("zen")).filter(|p| p.is_dir()) {
            return Some(format!("firefox:{}", dir.display()));
        }
        return Some("firefox".to_string());
    }
    if lower.contains("floorp") {
        if let Some(dir) = appdata.map(|a| a.join("Floorp")).filter(|p| p.is_dir()) {
            return Some(format!("firefox:{}", dir.display()));
        }
        return Some("firefox".to_string());
    }
    if lower.contains("firefox") {
        return Some("firefox".to_string());
    }
    if lower.contains("msedge") || lower.contains("edge") {
        return Some("edge".to_string());
    }
    if lower.contains("brave") {
        return Some("brave".to_string());
    }
    if lower.contains("vivaldi") {
        return Some("vivaldi".to_string());
    }
    if lower.contains("opera") {
        return Some("opera".to_string());
    }
    if lower.contains("chromium") {
        return Some("chromium".to_string());
    }
    if lower.contains("chrome") {
        return Some("chrome".to_string());
    }
    if lower.contains("whale") {
        return Some("whale".to_string());
    }
    None
}

/// Detects the user's default browser as a `yt-dlp --cookies-from-browser` target.
pub fn detect_default_browser_target() -> Result<String, CommandError> {
    imp::detect_default_browser_target()
}
