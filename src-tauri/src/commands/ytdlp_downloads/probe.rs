//! URL probing (`--flat-playlist -J`) for single tracks and playlists before enqueueing.

use crate::commands::error::{CommandError, ErrorCode};
use serde::{Deserialize, Serialize};
use std::time::Duration;

const PROBE_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct YtDlpProbeEntryDto {
    /// 1-based playlist index (compatible with `--playlist-items`).
    pub index: usize,
    pub id: Option<String>,
    pub title: String,
    pub uploader: Option<String>,
    pub duration_sec: Option<f64>,
    pub url: Option<String>,
    pub thumbnail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct YtDlpProbeResultDto {
    pub url: String,
    pub title: String,
    pub uploader: Option<String>,
    pub is_playlist: bool,
    pub entries: Vec<YtDlpProbeEntryDto>,
}

/// Probes `url` using the app's configured `yt-dlp` binary after validating the URL.
pub async fn probe_url(url: &str) -> Result<YtDlpProbeResultDto, CommandError> {
    let clean_url = url.trim();
    if clean_url.is_empty() {
        return Err(CommandError::validation("The URL must not be empty."));
    }
    metadata::net_guard::ensure_public_https_url(clean_url).await?;

    tokio::task::spawn_blocking(ensure_ytdlp).await??;
    probe_url_with_command(crate::platform::env::ytdlp_tokio_command(), clean_url).await
}

/// Whether yt-dlp is there. Blocking.
pub(super) fn ensure_ytdlp() -> Result<(), CommandError> {
    if crate::platform::env::is_ytdlp_available() {
        return Ok(());
    }
    Err(CommandError::tool_missing(format!(
        "yt-dlp is not installed. Install it in {} to download audio from URLs.",
        providers::youtube::TOOLS_SETTINGS_HINT
    )))
}

/// Runs `--flat-playlist -J` with a pre-built `Command` (used directly in tests with a fake binary).
pub async fn probe_url_with_command(
    mut cmd: tokio::process::Command,
    url: &str,
) -> Result<YtDlpProbeResultDto, CommandError> {
    cmd.args(["--ignore-config", "--flat-playlist", "-J"])
        .args(["--no-warnings", "--", url])
        .kill_on_drop(true);
    crate::platform::env::lower_child_priority(&mut cmd);

    let output = tokio::time::timeout(PROBE_TIMEOUT, cmd.output())
        .await
        .map_err(|_| CommandError::new(ErrorCode::Network, "URL probe timed out after 60 s."))?
        .map_err(|e| CommandError::from(e).context("Failed to start yt-dlp for URL probe"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let msg = if detail.is_empty() {
            "yt-dlp failed to inspect this URL.".to_string()
        } else {
            format!("Failed to inspect URL: {detail}")
        };
        return Err(CommandError::new(ErrorCode::Network, msg));
    }

    parse_probe_json(url, &output.stdout)
}

fn non_empty_str(val: Option<&serde_json::Value>) -> Option<String> {
    val.and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn entry_from_value(
    index: usize,
    v: &serde_json::Value,
    fallback_url: Option<&str>,
) -> YtDlpProbeEntryDto {
    let id = non_empty_str(v.get("id"));
    let title = non_empty_str(v.get("title")).unwrap_or_else(|| "Untitled".to_string());
    let uploader = ["uploader", "channel", "artist"];
    let uploader = uploader.iter().find_map(|key| non_empty_str(v.get(key)));
    let duration_sec = v
        .get("duration")
        .and_then(serde_json::Value::as_f64)
        .filter(|d| d.is_finite() && *d >= 0.0);
    let url = non_empty_str(v.get("webpage_url"))
        .or_else(|| non_empty_str(v.get("url")))
        .or_else(|| fallback_url.map(str::to_string));
    let thumbnail = non_empty_str(v.get("thumbnail")).or_else(|| {
        v.get("thumbnails")
            .and_then(|t| t.as_array())
            .and_then(|arr| arr.last())
            .and_then(|item| non_empty_str(item.get("url")))
    });

    YtDlpProbeEntryDto {
        index,
        id,
        title,
        uploader,
        duration_sec,
        url,
        thumbnail,
    }
}

/// Parses raw JSON from `yt-dlp --flat-playlist -J` into [`YtDlpProbeResultDto`].
pub fn parse_probe_json(url: &str, raw: &[u8]) -> Result<YtDlpProbeResultDto, CommandError> {
    let root: serde_json::Value = serde_json::from_slice(raw)
        .map_err(|e| CommandError::internal(format!("Invalid JSON returned by yt-dlp: {e}")))?;

    let uploader =
        non_empty_str(root.get("uploader")).or_else(|| non_empty_str(root.get("channel")));

    if let Some(entries_arr) = root.get("entries").and_then(|v| v.as_array()) {
        let entries: Vec<YtDlpProbeEntryDto> = entries_arr
            .iter()
            .enumerate()
            .filter(|(_, item)| !item.is_null())
            .map(|(idx, item)| entry_from_value(idx + 1, item, None))
            .collect();
        let title = non_empty_str(root.get("title"))
            .or_else(|| entries.first().map(|e| e.title.clone()))
            .unwrap_or_else(|| "Playlist".to_string());
        return Ok(YtDlpProbeResultDto {
            url: url.to_string(),
            title,
            uploader,
            is_playlist: true,
            entries,
        });
    }

    let entry = entry_from_value(1, &root, Some(url));
    let title = entry.title.clone();
    Ok(YtDlpProbeResultDto {
        url: url.to_string(),
        title,
        uploader,
        is_playlist: false,
        entries: vec![entry],
    })
}
