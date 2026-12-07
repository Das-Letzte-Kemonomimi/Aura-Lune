//! In-app `yt-dlp` binary resolution, version probing, and SHA-256 verified updates.

use super::{refresh_youtube_tool_limitation, reload_registry_from_db};
use crate::commands::error::{CommandError, ErrorCode};
use crate::updater::check::parse_sha256sums;
use crate::updater::install::validate_asset_url;
use crate::AppState;
use downloads::{DownloadProvider, HttpDownloadProvider};
use metadata::http::{build_client, send_with_retry};
use metadata::net_guard::ensure_public_https_url;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};

static YTDLP_MUTATION_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
static STAGING_SEQ: AtomicU64 = AtomicU64::new(1);

fn ytdlp_mutation_lock() -> &'static tokio::sync::Mutex<()> {
    YTDLP_MUTATION_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}
use std::time::Duration;
use tauri::{AppHandle, Manager, State};

const YTDLP_RELEASE_BASE: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
const MAX_CHECKSUMS_BYTES: u64 = 256 * 1024;
const PROBE_TIMEOUT: Duration = Duration::from_secs(4);
const FETCH_TIMEOUT: Duration = Duration::from_secs(20);
const JS_RUNTIME_CANDIDATES: &[&str] = &["deno", "node", "nodejs", "bun", "qjs"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum YtDlpBinarySource {
    Managed,
    Bundled,
    System,
    Missing,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtDlpStatus {
    pub source: YtDlpBinarySource,
    pub available: bool,
    pub version: Option<String>,
    pub executable_path: Option<String>,
    pub has_managed_override: bool,
    pub js_runtime: Option<String>,
}

/// Parses dotted numeric `yt-dlp --version` strings (e.g. `2026.03.17` or `2026.3.17.post1`).
pub fn parse_ytdlp_version_tuple(raw: &str) -> Option<(u32, u32, u32, u32)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parts: Vec<u32> = trimmed
        .split('.')
        .take(4)
        .filter_map(|seg| {
            let digits: String = seg.chars().take_while(|c| c.is_ascii_digit()).collect();
            if digits.is_empty() {
                None
            } else {
                digits.parse::<u32>().ok()
            }
        })
        .collect();
    if parts.len() < 3 {
        return None;
    }
    Some((
        parts[0],
        parts[1],
        parts[2],
        parts.get(3).copied().unwrap_or(0),
    ))
}

/// Returns `true` when `candidate` represents a strictly newer version than `baseline`.
pub fn is_version_newer(candidate: &str, baseline: &str) -> bool {
    match (
        parse_ytdlp_version_tuple(candidate),
        parse_ytdlp_version_tuple(baseline),
    ) {
        (Some(a), Some(b)) => a > b,
        _ => false,
    }
}

fn asset_name_for_arch() -> Result<&'static str, CommandError> {
    match std::env::consts::ARCH {
        "x86_64" => Ok("yt-dlp_linux"),
        "aarch64" => Ok("yt-dlp_linux_aarch64"),
        other => Err(CommandError::validation(format!(
            "Unsupported architecture for standalone yt-dlp updates: {other}"
        ))),
    }
}

fn probe_ytdlp_version_sync(path: &Path) -> Option<String> {
    use std::process::Stdio;
    let mut cmd = crate::setup::host_command(path);
    cmd.arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = cmd.spawn().ok()?;
    let deadline = std::time::Instant::now() + PROBE_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let output = child.wait_with_output().ok()?;
                let ver = String::from_utf8_lossy(&output.stdout).trim().to_string();
                return (!ver.is_empty()).then_some(ver);
            }
            Ok(None) => {
                if std::time::Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => {
                let _ = child.kill();
                return None;
            }
        }
    }
}

async fn probe_ytdlp_version_async(path: &Path) -> Result<String, CommandError> {
    let mut cmd = crate::setup::host_tokio_command(path);
    cmd.arg("--version").kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(6), cmd.output())
        .await
        .map_err(|_| {
            CommandError::validation("Downloaded yt-dlp binary timed out during verification")
        })?
        .map_err(|e| {
            CommandError::from(e)
                .context("Failed to execute downloaded yt-dlp binary for verification")
        })?;
    if !output.status.success() {
        return Err(CommandError::validation(
            "Downloaded yt-dlp binary failed self-check (--version)",
        ));
    }
    let ver = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if ver.is_empty() {
        return Err(CommandError::validation(
            "Downloaded yt-dlp binary did not report a valid version",
        ));
    }
    Ok(ver)
}

/// Probes available `yt-dlp` binaries (`managed` > newer of `system`/`bundled`), updates
/// the active binary override in `setup::linux_env`, refreshes limitation state, and returns status.
pub fn refresh_ytdlp_resolution_sync(data_dir: &Path) -> YtDlpStatus {
    let host_path = crate::setup::host_path_without_appdir();
    let js_runtime =
        crate::setup::find_executable_path_in_path(host_path.as_deref(), JS_RUNTIME_CANDIDATES)
            .map(|(name, _)| name);

    let managed = crate::setup::managed_ytdlp_path_in(data_dir);
    let has_managed = crate::setup::is_executable_file(&managed);
    let bundled = crate::setup::resolve_bundled_ytdlp_executable();
    let system = crate::setup::find_executable_path_in_path(host_path.as_deref(), &["yt-dlp"])
        .map(|(_, p)| p);

    let (source, chosen_path, version): (YtDlpBinarySource, Option<PathBuf>, Option<String>) =
        if has_managed {
            let ver = probe_ytdlp_version_sync(&managed);
            crate::setup::set_preferred_ytdlp_override(Some(managed.clone()));
            (YtDlpBinarySource::Managed, Some(managed), ver)
        } else {
            match (bundled, system) {
                (Some(b_path), Some(s_path)) => {
                    let b_ver = probe_ytdlp_version_sync(&b_path);
                    let s_ver = probe_ytdlp_version_sync(&s_path);
                    let pick_system = match (s_ver.as_deref(), b_ver.as_deref()) {
                        (Some(sv), Some(bv)) => is_version_newer(sv, bv),
                        (Some(_), None) => true,
                        _ => false,
                    };
                    if pick_system {
                        crate::setup::set_preferred_ytdlp_override(Some(s_path.clone()));
                        (YtDlpBinarySource::System, Some(s_path), s_ver)
                    } else {
                        crate::setup::set_preferred_ytdlp_override(Some(b_path.clone()));
                        (YtDlpBinarySource::Bundled, Some(b_path), b_ver)
                    }
                }
                (Some(b_path), None) => {
                    let b_ver = probe_ytdlp_version_sync(&b_path);
                    crate::setup::set_preferred_ytdlp_override(Some(b_path.clone()));
                    (YtDlpBinarySource::Bundled, Some(b_path), b_ver)
                }
                (None, Some(s_path)) => {
                    let s_ver = probe_ytdlp_version_sync(&s_path);
                    crate::setup::set_preferred_ytdlp_override(Some(s_path.clone()));
                    (YtDlpBinarySource::System, Some(s_path), s_ver)
                }
                (None, None) => {
                    crate::setup::set_preferred_ytdlp_override(None);
                    (YtDlpBinarySource::Missing, None, None)
                }
            }
        };

    let available = source != YtDlpBinarySource::Missing;
    refresh_youtube_tool_limitation();

    YtDlpStatus {
        source,
        available,
        version,
        executable_path: chosen_path.map(|p| p.to_string_lossy().into_owned()),
        has_managed_override: has_managed,
        js_runtime,
    }
}

async fn fetch_expected_ytdlp_sha256(
    client: &reqwest::Client,
    asset_name: &str,
) -> Result<String, CommandError> {
    let sums_url = format!("{YTDLP_RELEASE_BASE}/SHA2-256SUMS");
    validate_asset_url(&sums_url)?;
    ensure_public_https_url(&sums_url).await?;

    let resp = send_with_retry(client.get(&sums_url)).await.map_err(|e| {
        CommandError::new(
            ErrorCode::Network,
            format!("Failed to fetch yt-dlp SHA2-256SUMS: {e}"),
        )
    })?;
    if !resp.status().is_success() {
        return Err(CommandError::new(
            ErrorCode::Network,
            format!(
                "Failed to download yt-dlp checksums (HTTP {})",
                resp.status()
            ),
        ));
    }
    if resp
        .content_length()
        .is_some_and(|len| len > MAX_CHECKSUMS_BYTES)
    {
        return Err(CommandError::new(
            ErrorCode::Network,
            "yt-dlp SHA2-256SUMS exceeded maximum allowed size",
        ));
    }
    let mut raw = Vec::new();
    let mut resp = resp;
    while let Some(chunk) = resp.chunk().await.map_err(|e| {
        CommandError::new(
            ErrorCode::Network,
            format!("Failed to read yt-dlp SHA2-256SUMS: {e}"),
        )
    })? {
        let next_len = raw.len().checked_add(chunk.len()).ok_or_else(|| {
            CommandError::new(
                ErrorCode::Network,
                "yt-dlp SHA2-256SUMS exceeded maximum allowed size",
            )
        })?;
        if (next_len as u64) > MAX_CHECKSUMS_BYTES {
            return Err(CommandError::new(
                ErrorCode::Network,
                "yt-dlp SHA2-256SUMS exceeded maximum allowed size",
            ));
        }
        raw.extend_from_slice(&chunk);
    }
    let body = String::from_utf8(raw).map_err(|e| {
        CommandError::new(
            ErrorCode::Network,
            format!("Failed to decode yt-dlp SHA2-256SUMS: {e}"),
        )
    })?;
    parse_sha256sums(&body, asset_name).ok_or_else(|| {
        CommandError::validation(format!(
            "yt-dlp SHA2-256SUMS did not contain a valid checksum for {asset_name}"
        ))
    })
}

#[tauri::command]
pub async fn search_get_ytdlp_status(app: AppHandle) -> Result<YtDlpStatus, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    tokio::task::spawn_blocking(move || refresh_ytdlp_resolution_sync(&data_dir))
        .await
        .map_err(|e| CommandError::internal(format!("yt-dlp status task failed: {e}")))
}

#[tauri::command]
pub async fn search_update_ytdlp(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<YtDlpStatus, CommandError> {
    let asset_name = asset_name_for_arch()?;
    let asset_url = format!("{YTDLP_RELEASE_BASE}/{asset_name}");
    validate_asset_url(&asset_url)?;
    ensure_public_https_url(&asset_url).await?;

    let client = build_client(FETCH_TIMEOUT);
    let expected_sha256 = fetch_expected_ytdlp_sha256(&client, asset_name).await?;

    let _mutation_guard = ytdlp_mutation_lock().lock().await;
    let data_dir = app.path().app_data_dir()?;
    let target_path = crate::setup::managed_ytdlp_path_in(&data_dir);
    let seq = STAGING_SEQ.fetch_add(1, Ordering::Relaxed);
    let staging_path =
        target_path.with_file_name(format!("yt-dlp.download.{}.{seq}", std::process::id()));
    let _ = tokio::fs::remove_file(&staging_path).await;

    let download_res = HttpDownloadProvider::new()
        .download(
            &asset_url,
            &staging_path,
            Some(&expected_sha256),
            Arc::new(AtomicBool::new(false)),
            None,
        )
        .await;
    if let Err(err) = download_res {
        let _ = tokio::fs::remove_file(&staging_path).await;
        return Err(CommandError::from(err).context("Failed to download yt-dlp update"));
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(err) =
            tokio::fs::set_permissions(&staging_path, std::fs::Permissions::from_mode(0o755)).await
        {
            let _ = tokio::fs::remove_file(&staging_path).await;
            return Err(
                CommandError::from(err).context("Failed to set executable permissions on yt-dlp")
            );
        }
    }

    if let Err(err) = probe_ytdlp_version_async(&staging_path).await {
        let _ = tokio::fs::remove_file(&staging_path).await;
        return Err(err);
    }

    if let Err(err) = tokio::fs::rename(&staging_path, &target_path).await {
        let _ = tokio::fs::remove_file(&staging_path).await;
        return Err(CommandError::from(err).context("Failed to install updated yt-dlp binary"));
    }

    let status_dir = data_dir.clone();
    let status = tokio::task::spawn_blocking(move || refresh_ytdlp_resolution_sync(&status_dir))
        .await
        .map_err(|e| CommandError::internal(format!("yt-dlp status refresh failed: {e}")))?;
    reload_registry_from_db(&state, &data_dir).await?;
    Ok(status)
}

#[tauri::command]
pub async fn search_reset_ytdlp(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<YtDlpStatus, CommandError> {
    let _mutation_guard = ytdlp_mutation_lock().lock().await;
    let data_dir = app.path().app_data_dir()?;
    let managed = crate::setup::managed_ytdlp_path_in(&data_dir);
    if managed.exists() {
        tokio::fs::remove_file(&managed).await.map_err(|e| {
            CommandError::from(e).context("Failed to remove managed yt-dlp override")
        })?;
    }
    let status_dir = data_dir.clone();
    let status = tokio::task::spawn_blocking(move || refresh_ytdlp_resolution_sync(&status_dir))
        .await
        .map_err(|e| CommandError::internal(format!("yt-dlp status refresh failed: {e}")))?;
    reload_registry_from_db(&state, &data_dir).await?;
    Ok(status)
}
