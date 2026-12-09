//! Shared `yt-dlp` subprocess runner, PATH runtime detection, and audio metadata parsing.

use super::cache::{self, CachedYouTubeSidecar};
use crate::model::{LimitationSeverity, ProviderLimitation, ResolvedStream};
use crate::ProviderError;
use async_trait::async_trait;
use std::path::{Path, PathBuf};
use std::time::Duration;

const YTDLP_RESOLVE_TIMEOUT: Duration = Duration::from_secs(45);
const CACHE_TOUCH_MIN_AGE: Duration = Duration::from_secs(5 * 60);
const YTDLP_PRINT_FORMAT: &str =
    "%(acodec)s\t%(abr)s\t%(asr)s\t%(ext)s\t%(title)s\t%(artist,uploader,channel)s\t%(album)s\t%(duration)s\t%(thumbnail)s";

/// Host hook so `src-tauri` can spawn `yt-dlp` via `setup::ytdlp_tokio_command` (AppImage-safe).
#[async_trait]
pub trait YtDlpRunner: Send + Sync {
    async fn resolve_audio_stream(
        &self,
        video_id: &str,
        watch_url: &str,
        cache_dir: &Path,
        cookies_path: Option<&Path>,
        use_fallback_client: bool,
    ) -> Result<ResolvedStream, ProviderError>;
}

pub struct DefaultYtDlpRunner;

#[async_trait]
impl YtDlpRunner for DefaultYtDlpRunner {
    async fn resolve_audio_stream(
        &self,
        video_id: &str,
        watch_url: &str,
        cache_dir: &Path,
        cookies_path: Option<&Path>,
        use_fallback_client: bool,
    ) -> Result<ResolvedStream, ProviderError> {
        run_ytdlp_command(
            tokio::process::Command::new("yt-dlp"),
            video_id,
            watch_url,
            cache_dir,
            cookies_path,
            use_fallback_client,
        )
        .await
    }
}

fn normalize_codec_label(acodec: Option<&str>, ext: Option<&str>) -> Option<String> {
    let raw = acodec
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("none") && *s != "NA")
        .or_else(|| ext.map(str::trim).filter(|s| !s.is_empty() && *s != "NA"))?;
    let upper = raw.to_ascii_uppercase();
    if upper.starts_with("MP4A") {
        Some("AAC".to_string())
    } else if upper == "WEBM" {
        Some("OPUS".to_string())
    } else {
        Some(upper)
    }
}

fn clean_print_field(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() || trimmed == "NA" || trimmed == "None" {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn parse_ytdlp_print_meta(line: &str) -> Option<CachedYouTubeSidecar> {
    let cols: Vec<&str> = line.split('\t').collect();
    if cols.len() < 9 {
        return None;
    }
    let acodec = clean_print_field(cols.first().copied());
    let abr = clean_print_field(cols.get(1).copied())
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|&v| v > 0.0)
        .map(|v| v.round() as u32);
    let asr = clean_print_field(cols.get(2).copied())
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|&v| v > 0.0)
        .map(|v| v.round() as u32);
    let ext = clean_print_field(cols.get(3).copied());
    let title = clean_print_field(cols.get(4).copied());
    let artist = clean_print_field(cols.get(5).copied());
    let album = clean_print_field(cols.get(6).copied());
    let duration_ms = clean_print_field(cols.get(7).copied())
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|&d| d > 0.0)
        .map(|d| (d * 1000.0).round() as u64);
    let cover_url = clean_print_field(cols.get(8).copied())
        .filter(|u| u.starts_with("https://") || u.starts_with("http://"));
    Some(CachedYouTubeSidecar {
        title,
        artist,
        album,
        duration_ms,
        cover_url,
        codec: normalize_codec_label(acodec.as_deref(), ext.as_deref()),
        bitrate_kbps: abr,
        sample_rate_hz: asr,
    })
}

fn extension_to_mime(ext: Option<&str>) -> Option<String> {
    match ext.unwrap_or("").trim().to_ascii_lowercase().as_str() {
        "webm" => Some("audio/webm".to_string()),
        "m4a" | "mp4" => Some("audio/mp4".to_string()),
        "opus" => Some("audio/opus".to_string()),
        "ogg" => Some("audio/ogg".to_string()),
        "mp3" => Some("audio/mpeg".to_string()),
        _ => None,
    }
}

fn path_to_resolved_stream(
    path: &Path,
    sidecar: Option<&CachedYouTubeSidecar>,
) -> Result<ResolvedStream, ProviderError> {
    let url = reqwest::Url::from_file_path(path)
        .map_err(|_| {
            ProviderError::Internal(format!(
                "Could not convert downloaded track path '{}' to file:// URL.",
                path.display()
            ))
        })?
        .to_string();
    let ext = path.extension().and_then(|e| e.to_str());
    let mime_type = extension_to_mime(ext);
    let codec = sidecar
        .and_then(|s| s.codec.clone())
        .or_else(|| normalize_codec_label(None, ext));
    Ok(ResolvedStream {
        url,
        mime_type,
        bitrate_kbps: sidecar.and_then(|s| s.bitrate_kbps),
        codec,
        sample_rate_hz: sidecar.and_then(|s| s.sample_rate_hz),
        local_path: Some(path.to_string_lossy().into_owned()),
        headers: Vec::new(),
        expires_at_epoch_ms: None,
        duration_ms: sidecar.and_then(|s| s.duration_ms),
    })
}

/// Returns a locally cached audio stream when present on disk, refreshing its LRU mtime when stale.
pub fn resolve_cached_local_stream(cache_dir: &Path, video_id: &str) -> Option<ResolvedStream> {
    let safe_id = cache::sanitize_cache_id(video_id);
    let existing = cache::find_cached_audio_file(cache_dir, &safe_id)?;
    cache::touch_cache_file_if_stale(&existing, CACHE_TOUCH_MIN_AGE);
    let sidecar = cache::read_sidecar_meta(cache_dir, &safe_id);
    path_to_resolved_stream(&existing, sidecar.as_ref()).ok()
}

pub fn classify_ytdlp_error(stderr: &str) -> ProviderError {
    let msg = stderr.trim();
    if msg.is_empty() {
        return ProviderError::Network(
            "yt-dlp could not download a playable audio stream.".to_string(),
        );
    }
    let lower = msg.to_ascii_lowercase();
    if lower.contains("sign in to confirm you")
        || lower.contains("not a bot")
        || lower.contains("cookies are required")
        || lower.contains("login required")
    {
        return ProviderError::Auth(
            "YouTube requested account verification for this track. Sign in to YouTube Music in Settings -> Providers (or refresh your cookies)."
                .to_string(),
        );
    }
    if lower.contains("signature extraction failed")
        || lower.contains("nsig extraction failed")
        || lower.contains("only images are available")
        || lower.contains("requested format is not available")
    {
        return ProviderError::Network(format!(
            "yt-dlp stream extraction failed ({msg}). Try updating yt-dlp in Settings -> Providers or checking that deno/node is installed."
        ));
    }
    ProviderError::Network(format!("yt-dlp download failed: {msg}"))
}

/// Shared `yt-dlp` download invocation using `yt-dlp` directly as the transport base so
/// YouTube anti-bot checks, PoTokens, retries, and cookies work reliably and GStreamer
/// plays a local `file://` audio stream with full timeline seeking.
pub async fn run_ytdlp_command(
    mut cmd: tokio::process::Command,
    video_id: &str,
    watch_url: &str,
    cache_dir: &Path,
    cookies_path: Option<&Path>,
    use_fallback_client: bool,
) -> Result<ResolvedStream, ProviderError> {
    let safe_id = cache::sanitize_cache_id(video_id);
    if !use_fallback_client {
        if let Some(cached) = resolve_cached_local_stream(cache_dir, video_id) {
            return Ok(cached);
        }
    } else {
        cache::remove_cached_audio_files(cache_dir, &safe_id);
    }

    tokio::fs::create_dir_all(cache_dir).await.map_err(|e| {
        ProviderError::Internal(format!(
            "Failed to create YouTube audio cache directory: {e}"
        ))
    })?;

    let output_template = cache_dir.join(format!("{safe_id}.%(ext)s"));
    cmd.arg("--no-playlist")
        .arg("--no-warnings")
        .arg("--no-simulate")
        .arg("--concurrent-fragments")
        .arg("4")
        .arg("-f")
        .arg("bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio")
        .arg("--print")
        .arg(YTDLP_PRINT_FORMAT)
        .arg("--print")
        .arg("after_move:filepath")
        .arg("-o")
        .arg(&output_template);

    if use_fallback_client {
        cmd.arg("--extractor-args")
            .arg("youtube:player_client=android_vr,mweb,web");
    }

    if let Some(cookies) = cookies_path.filter(|p| p.exists()) {
        cmd.arg("--cookies").arg(cookies);
    }

    cmd.arg("--").arg(watch_url).kill_on_drop(true);

    let started = std::time::Instant::now();
    let output = tokio::time::timeout(YTDLP_RESOLVE_TIMEOUT, cmd.output())
        .await
        .map_err(|_| {
            tracing::warn!(
                video_id,
                fallback = use_fallback_client,
                elapsed_ms = started.elapsed().as_millis() as u64,
                "yt-dlp download timed out"
            );
            ProviderError::Network("yt-dlp audio download timed out.".to_string())
        })?
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                ProviderError::ToolMissing(
                    "The 'yt-dlp' tool was not found on your system.\n\nInstall 'yt-dlp' to stream YouTube Music:\n• Arch Linux: sudo pacman -S yt-dlp\n• Debian / Ubuntu: sudo apt install yt-dlp\n• Fedora: sudo dnf install yt-dlp".to_string(),
                )
            } else {
                ProviderError::Internal(format!("Failed to start yt-dlp: {e}"))
            }
        })?;

    let elapsed_ms = started.elapsed().as_millis() as u64;
    if !output.status.success() {
        tracing::info!(
            video_id,
            fallback = use_fallback_client,
            elapsed_ms,
            "yt-dlp download failed"
        );
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(classify_ytdlp_error(&stderr));
    }
    tracing::info!(
        video_id,
        fallback = use_fallback_client,
        elapsed_ms,
        "yt-dlp download finished"
    );

    let stdout = String::from_utf8_lossy(&output.stdout);
    let lines: Vec<&str> = stdout
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let parsed_meta = lines.iter().find_map(|l| parse_ytdlp_print_meta(l));
    let printed_path = lines.iter().rev().map(PathBuf::from).find(|p| p.is_file());

    let final_path = printed_path
        .or_else(|| cache::find_cached_audio_file(cache_dir, &safe_id))
        .ok_or_else(|| {
            ProviderError::NotFound(
                "yt-dlp finished without writing a playable audio file.".to_string(),
            )
        })?;

    let merged_sidecar = match (cache::read_sidecar_meta(cache_dir, &safe_id), parsed_meta) {
        (Some(mut existing), Some(fresh)) => {
            if existing.title.is_none() {
                existing.title = fresh.title;
            }
            if existing.artist.is_none() {
                existing.artist = fresh.artist;
            }
            if existing.album.is_none() {
                existing.album = fresh.album;
            }
            if existing.duration_ms.is_none() {
                existing.duration_ms = fresh.duration_ms;
            }
            if existing.cover_url.is_none() {
                existing.cover_url = fresh.cover_url;
            }
            if fresh.codec.is_some() {
                existing.codec = fresh.codec;
            }
            if fresh.bitrate_kbps.is_some() {
                existing.bitrate_kbps = fresh.bitrate_kbps;
            }
            if fresh.sample_rate_hz.is_some() {
                existing.sample_rate_hz = fresh.sample_rate_hz;
            }
            Some(existing)
        }
        (None, Some(fresh)) => Some(fresh),
        (existing, None) => existing,
    };
    if let Some(ref sc) = merged_sidecar {
        cache::write_sidecar_meta(cache_dir, &safe_id, sc);
    }

    path_to_resolved_stream(&final_path, merged_sidecar.as_ref())
}

pub async fn run_ytdlp_download(
    runner: Option<&dyn YtDlpRunner>,
    video_id: &str,
    watch_url: &str,
    cache_dir: &Path,
    cookies_path: Option<&Path>,
    fallback: bool,
) -> Result<ResolvedStream, ProviderError> {
    match runner {
        Some(r) => {
            r.resolve_audio_stream(video_id, watch_url, cache_dir, cookies_path, fallback)
                .await
        }
        None => {
            DefaultYtDlpRunner
                .resolve_audio_stream(video_id, watch_url, cache_dir, cookies_path, fallback)
                .await
        }
    }
}

pub fn find_executable_in_path(path_var: Option<&std::ffi::OsStr>, names: &[&str]) -> bool {
    let Some(raw_path) = path_var else {
        return false;
    };
    for dir in std::env::split_paths(raw_path) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        for name in names {
            let candidate = dir.join(name);
            if !candidate.is_file() {
                continue;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if candidate
                    .metadata()
                    .map(|m| m.permissions().mode() & 0o111 != 0)
                    .unwrap_or(false)
                {
                    return true;
                }
            }
            #[cfg(not(unix))]
            {
                return true;
            }
        }
    }
    false
}

/// Checks whether `yt-dlp` (already resolved or on `PATH`) and a JS runtime (`deno`/`node`/`bun`) exist.
pub fn detect_ytdlp_tool_limitation(
    has_ytdlp: bool,
    path_var: Option<&std::ffi::OsStr>,
) -> Option<ProviderLimitation> {
    if !has_ytdlp {
        return Some(ProviderLimitation {
            severity: LimitationSeverity::Warning,
            summary:
                "yt-dlp was not found on your PATH. Install yt-dlp (plus deno or node) to stream YouTube Music."
                    .to_string(),
        });
    }
    if !find_executable_in_path(path_var, &["deno", "node", "nodejs", "bun", "qjs"]) {
        return Some(ProviderLimitation {
            severity: LimitationSeverity::Warning,
            summary:
                "No JavaScript runtime (deno or node) was found for yt-dlp; some YouTube Music streams may fail to load."
                    .to_string(),
        });
    }
    None
}

/// Checks whether `yt-dlp` and a JS runtime (`deno`/`node`/`bun`) are present in `PATH`.
pub fn detect_ytdlp_tool_limitation_in_path(
    path_var: Option<&std::ffi::OsStr>,
) -> Option<ProviderLimitation> {
    let has_ytdlp = find_executable_in_path(path_var, &["yt-dlp"]);
    detect_ytdlp_tool_limitation(has_ytdlp, path_var)
}
