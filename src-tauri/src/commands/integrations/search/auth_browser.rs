//! Default-browser sign-in and cookie import flow for YouTube Music.

use super::persist_verified_youtube_session;
use crate::commands::dialogs::open_external_url;
use crate::commands::error::{CommandError, ErrorCode};
use crate::AppState;
use providers::youtube::innertube::{extract_sapisid, to_cookie_header};
use providers::ProviderStatus;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager, State};
use tracing::info;

pub const YOUTUBE_AUTH_URL: &str = "https://accounts.google.com/AccountChooser?service=youtube&uilel=3&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26hl%3Den%26next%3Dhttps%253A%252F%252Fmusic.youtube.com%252F";
pub const PROVIDER_AUTH_UPDATED_EVENT: &str = "auralune://provider-auth-updated";

const COOKIE_IMPORT_TIMEOUT: Duration = Duration::from_secs(20);
const YOUTUBE_COOKIE_DOMAINS: [&str; 5] = [
    "youtube.com",
    "google.com",
    "googleusercontent.com",
    "googlevideo.com",
    "ytimg.com",
];

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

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

fn is_youtube_cookie_domain(raw_domain: &str) -> bool {
    let host = raw_domain
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase();
    if host.is_empty() {
        return false;
    }
    YOUTUBE_COOKIE_DOMAINS
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
}

fn is_exact_youtube_domain(raw_domain: &str) -> bool {
    let host = raw_domain
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase();
    host == "youtube.com" || host.ends_with(".youtube.com")
}

fn has_youtube_session_sid(cookie_header: &str) -> bool {
    cookie_header.split(';').any(|part| {
        let Some((name, value)) = part.trim().split_once('=') else {
            return false;
        };
        matches!(name.trim(), "SID" | "__Secure-3PSID" | "__Secure-1PSID")
            && !value.trim().is_empty()
    })
}

/// Filters a full Netscape `cookies.txt` dump down to YouTube/Google session cookies only.
pub fn filter_youtube_netscape_cookies(raw_netscape: &str) -> Option<String> {
    let mut kept_lines = Vec::new();
    let mut has_youtube_sapisid = false;
    for line in raw_netscape.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = trimmed.split('\t').collect();
        if cols.len() < 7 {
            continue;
        }
        if is_youtube_cookie_domain(cols[0]) {
            if is_exact_youtube_domain(cols[0])
                && matches!(
                    cols[5].trim(),
                    "SAPISID" | "__Secure-3PAPISID" | "__Secure-1PAPISID"
                )
                && !cols[6].trim().is_empty()
            {
                has_youtube_sapisid = true;
            }
            kept_lines.push(trimmed);
        }
    }

    if kept_lines.is_empty() || !has_youtube_sapisid {
        return None;
    }

    let netscape = format!("# Netscape HTTP Cookie File\n{}\n", kept_lines.join("\n"));
    let header = to_cookie_header(&netscape);
    let any_sid = kept_lines.iter().any(|line| {
        let cols: Vec<&str> = line.split('\t').collect();
        cols.len() >= 7
            && matches!(cols[5].trim(), "SID" | "__Secure-3PSID" | "__Secure-1PSID")
            && !cols[6].trim().is_empty()
    });
    if extract_sapisid(&header).is_none() || (!has_youtube_session_sid(&header) && !any_sid) {
        return None;
    }
    Some(netscape)
}

fn query_xdg_default(cmd: &str, args: &[&str]) -> Option<String> {
    let output = crate::setup::host_command(cmd).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let val = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!val.is_empty()).then_some(val)
}

fn detect_default_browser_target() -> Result<String, CommandError> {
    let detected = query_xdg_default("xdg-settings", &["get", "default-web-browser"])
        .or_else(|| query_xdg_default("xdg-mime", &["query", "default", "x-scheme-handler/https"]))
        .or_else(|| query_xdg_default("xdg-mime", &["query", "default", "text/html"]));

    if let Some(desktop_id) = detected {
        if let Some(target) = map_desktop_entry_to_ytdlp_browser(&desktop_id) {
            return Ok(target);
        }
        return Err(CommandError::validation(format!(
            "Default browser '{desktop_id}' cannot be auto-imported. Sign in in your browser and paste your Cookie header under Advanced below."
        )));
    }

    if let Ok(browser_env) = std::env::var("BROWSER") {
        let first = browser_env.split(':').next().unwrap_or("");
        if let Some(target) = map_desktop_entry_to_ytdlp_browser(first) {
            return Ok(target);
        }
    }

    Err(CommandError::validation(
        "Could not detect a supported default browser automatically. Sign in in your browser and paste your Cookie header under Advanced below.",
    ))
}

pub const NETSCAPE_COOKIE_HEADER: &[u8] = b"# Netscape HTTP Cookie File\n";

static TEMP_FILE_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Creates a private (`0600`) temporary file pre-seeded with the Netscape header so `yt-dlp --cookies` can load and overwrite it.
pub fn create_private_netscape_temp_file(dir: &Path) -> Result<PathBuf, CommandError> {
    use std::io::Write;

    std::fs::create_dir_all(dir)
        .map_err(|e| CommandError::from(e).context("Failed to prepare provider cookie dir"))?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = TEMP_FILE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let path = dir.join(format!(
        ".import-cookies-{}-{nanos}-{seq}.txt",
        std::process::id()
    ));

    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }

    let mut file = opts
        .open(&path)
        .map_err(|e| CommandError::from(e).context("Failed to allocate temporary cookie file"))?;
    file.write_all(NETSCAPE_COOKIE_HEADER)
        .map_err(|e| CommandError::from(e).context("Failed to initialize temporary cookie file"))?;
    Ok(path)
}

fn create_private_temp_cookie_path(data_dir: &Path) -> Result<TempFileGuard, CommandError> {
    let dir = data_dir.join("providers").join("youtube");
    let path = create_private_netscape_temp_file(&dir)?;
    Ok(TempFileGuard(path))
}

#[tauri::command]
pub async fn search_open_youtube_auth_browser() -> Result<(), CommandError> {
    info!("Tauri command: search_open_youtube_auth_browser");
    tokio::task::spawn_blocking(|| open_external_url(YOUTUBE_AUTH_URL.to_string()))
        .await
        .map_err(|e| CommandError::internal(format!("Browser launch task failed: {e}")))??;
    Ok(())
}

#[tauri::command]
pub async fn search_import_youtube_browser_cookies(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ProviderStatus, CommandError> {
    info!("Tauri command: search_import_youtube_browser_cookies");
    if crate::setup::is_flatpak() {
        return Err(CommandError::validation(
            "The Flatpak version cannot read your browser's cookies. Paste your cookies manually below.",
        ));
    }
    let browser_target = tokio::task::spawn_blocking(detect_default_browser_target)
        .await
        .map_err(|e| CommandError::internal(format!("Browser detection task failed: {e}")))??;

    let data_dir = app.path().app_data_dir()?;
    let temp_guard =
        tokio::task::spawn_blocking(move || create_private_temp_cookie_path(&data_dir))
            .await
            .map_err(|e| CommandError::internal(format!("Cookie temp path task failed: {e}")))??;
    let temp_path = temp_guard.0.clone();

    let mut cmd = crate::setup::ytdlp_tokio_command();
    cmd.args([
        "--ignore-config",
        "--cookies-from-browser",
        &browser_target,
        "--cookies",
    ])
    .arg(&temp_path)
    .arg("--list-impersonate-targets")
    .kill_on_drop(true);

    let output = tokio::time::timeout(COOKIE_IMPORT_TIMEOUT, cmd.output())
        .await
        .map_err(|_| {
            CommandError::new(
                ErrorCode::Network,
                "Timed out reading cookies from your default browser. Close any keyring prompt or paste cookies manually below.",
            )
        })?
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                CommandError::tool_missing(format!(
                    "yt-dlp is not installed. Install it in {} or paste cookies manually below.",
                    providers::youtube::TOOLS_SETTINGS_HINT
                ))
            } else {
                CommandError::from(e).context("Failed to run yt-dlp browser cookie import")
            }
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let detail = stderr.lines().last().unwrap_or(&stderr).trim();
        let msg = if detail.is_empty() {
            format!("Could not read cookies from '{browser_target}'.")
        } else {
            format!("Could not read cookies from '{browser_target}': {detail}")
        };
        return Err(CommandError::validation(format!(
            "{msg} Make sure you are signed in to music.youtube.com in your default browser, or paste your cookies manually below."
        )));
    }

    let raw_dump = tokio::fs::read_to_string(&temp_path)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to read exported browser cookies"))?;
    drop(temp_guard);

    let filtered = filter_youtube_netscape_cookies(&raw_dump).ok_or_else(|| {
        CommandError::validation(
            "No active YouTube Music session was found in your default browser. Sign in to music.youtube.com in the opened browser tab and try again, or paste your cookies manually below.",
        )
    })?;

    let status = persist_verified_youtube_session(&app, &state, &filtered).await?;
    let _ = app.emit(PROVIDER_AUTH_UPDATED_EVENT, &status);
    Ok(status)
}
