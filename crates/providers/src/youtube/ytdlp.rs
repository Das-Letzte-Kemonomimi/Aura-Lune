//! Shared `yt-dlp` subprocess runner, PATH runtime detection, and audio metadata parsing.

use super::cache::{self, CachedYouTubeSidecar};
use super::quality::{StreamQuality, YTDLP_AUDIO_FORMAT};
use crate::model::{LimitationSeverity, ProviderLimitation, ResolvedStream};
use crate::ProviderError;
use async_trait::async_trait;
use std::path::{Path, PathBuf};
use std::time::Duration;

const YTDLP_RESOLVE_TIMEOUT: Duration = Duration::from_secs(45);
/// Error text for a timed-out run; [`should_retry_with_default_client`] never retries it.
const YTDLP_TIMEOUT_MESSAGE: &str = "yt-dlp audio download timed out.";
/// A successful run slower than this is logged as a warning: it usually means YouTube made the
/// client wait ("Sleeping N seconds as required by the site") or the client regressed.
const SLOW_RESOLVE_WARN: Duration = Duration::from_secs(5);
/// YouTube player client tried first. It returns the same Opus stream as yt-dlp's defaults without
/// the pre-roll ad wait the default clients get (1.4–1.9 s against 7–8 s, measured 2026-12).
/// Never combine it with `default` in one run: `visionos,default` was refused with HTTP 403.
pub const PRIMARY_PLAYER_CLIENT: &str = "visionos";
const CACHE_TOUCH_MIN_AGE: Duration = Duration::from_secs(5 * 60);
const YTDLP_PRINT_FORMAT: &str =
    "%(acodec)s\t%(abr)s\t%(asr)s\t%(ext)s\t%(title)s\t%(artist,uploader,channel)s\t%(album)s\t%(duration)s\t%(thumbnail)s\t%(format_id)s";

/// One yt-dlp download of a YouTube track's audio into the stream cache.
#[derive(Debug, Clone, Copy)]
pub struct YtDlpRequest<'a> {
    pub video_id: &'a str,
    pub watch_url: &'a str,
    pub cache_dir: &'a Path,
    pub cookies_path: Option<&'a Path>,
    /// `false` for the first run ([`PRIMARY_PLAYER_CLIENT`]), `true` for the retry with yt-dlp's
    /// own default clients.
    pub use_fallback_client: bool,
    pub quality: StreamQuality,
}

/// Host hook so `src-tauri` can spawn `yt-dlp` via `setup::ytdlp_tokio_command` (AppImage-safe).
#[async_trait]
pub trait YtDlpRunner: Send + Sync {
    async fn resolve_audio_stream(
        &self,
        request: &YtDlpRequest<'_>,
    ) -> Result<ResolvedStream, ProviderError>;
}

pub struct DefaultYtDlpRunner;

#[async_trait]
impl YtDlpRunner for DefaultYtDlpRunner {
    async fn resolve_audio_stream(
        &self,
        request: &YtDlpRequest<'_>,
    ) -> Result<ResolvedStream, ProviderError> {
        #[cfg(windows)]
        let mut cmd = tokio::process::Command::new("yt-dlp");
        #[cfg(not(windows))]
        let cmd = tokio::process::Command::new("yt-dlp");
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        run_ytdlp_command(cmd, request).await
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
    let format_id = clean_print_field(cols.get(9).copied());
    Some(CachedYouTubeSidecar {
        title,
        artist,
        album,
        duration_ms,
        cover_url,
        codec: normalize_codec_label(acodec.as_deref(), ext.as_deref()),
        bitrate_kbps: abr,
        sample_rate_hz: asr,
        format_id,
        ..Default::default()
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
        replaygain_track_gain_db: sidecar.and_then(|s| s.track_gain_db),
        replaygain_track_peak: sidecar.and_then(|s| s.track_peak),
    })
}

/// Returns a locally cached audio stream when present on disk and downloaded at `min_quality` or
/// better, refreshing its LRU mtime when stale. Files from before quality tiers count as
/// [`StreamQuality::Best`]: they were fetched without a bitrate limit.
pub fn resolve_cached_local_stream(
    cache_dir: &Path,
    video_id: &str,
    min_quality: StreamQuality,
) -> Option<ResolvedStream> {
    let safe_id = cache::sanitize_cache_id(video_id);
    let existing = cache::find_cached_audio_file(cache_dir, &safe_id)?;
    let sidecar = cache::read_sidecar_meta(cache_dir, &safe_id);
    let cached_quality = sidecar.as_ref().and_then(|s| s.quality).unwrap_or_default();
    if !cached_quality.satisfies(min_quality) {
        return None;
    }
    cache::touch_cache_file_if_stale(&existing, CACHE_TOUCH_MIN_AGE);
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
        || lower.contains("javascript runtime")
    {
        return ProviderError::Network(format!(
            "yt-dlp stream extraction failed ({msg}). Update yt-dlp and install Deno in {TOOLS_SETTINGS_HINT}."
        ));
    }
    ProviderError::Network(format!("yt-dlp download failed: {msg}"))
}

/// `--extractor-args` value for a run, or `None` to keep yt-dlp's default player clients.
pub fn player_client_extractor_args(use_fallback_client: bool) -> Option<String> {
    if use_fallback_client {
        return None;
    }
    Some(format!("youtube:player_client={PRIMARY_PLAYER_CLIENT}"))
}

/// Whether a failed run with [`PRIMARY_PLAYER_CLIENT`] is worth one more run with yt-dlp's default
/// clients. Only failures that another client can fix qualify (unavailable formats, extraction
/// errors, HTTP refusals, no file written). Sign-in checks, missing tools and timeouts fail the same
/// way with every client, so retrying them would only double the wait.
pub fn should_retry_with_default_client(err: &ProviderError) -> bool {
    match err {
        ProviderError::NotFound(_) => true,
        ProviderError::Network(message) => message != YTDLP_TIMEOUT_MESSAGE,
        ProviderError::Auth(_)
        | ProviderError::ToolMissing(_)
        | ProviderError::Validation(_)
        | ProviderError::Unsupported(_)
        | ProviderError::Internal(_) => false,
    }
}

/// Downloads the track, replacing any cached file of it. Callers look in the cache first.
///
/// Shared `yt-dlp` download invocation using `yt-dlp` directly as the transport base so
/// YouTube anti-bot checks, PoTokens, retries, and cookies work reliably and GStreamer
/// plays a local `file://` audio stream with full timeline seeking.
pub async fn run_ytdlp_command(
    mut cmd: tokio::process::Command,
    request: &YtDlpRequest<'_>,
) -> Result<ResolvedStream, ProviderError> {
    let YtDlpRequest {
        video_id,
        watch_url,
        cache_dir,
        cookies_path,
        use_fallback_client,
        quality,
    } = *request;
    let safe_id = cache::sanitize_cache_id(video_id);
    // A file left over from a lower quality tier (or a failed client) would make yt-dlp report
    // "already downloaded" and keep it, mislabelled with the new tier.
    let (dir, id) = (cache_dir.to_path_buf(), safe_id.clone());
    tokio::task::spawn_blocking(move || cache::remove_cached_audio_files(&dir, &id))
        .await
        .map_err(|e| ProviderError::Internal(format!("Cache cleanup failed: {e}")))?;

    tokio::fs::create_dir_all(cache_dir).await.map_err(|e| {
        ProviderError::Internal(format!(
            "Failed to create YouTube audio cache directory: {e}"
        ))
    })?;

    let output_template = cache_dir.join(format!("{safe_id}.%(ext)s"));
    // Never the user's own yt-dlp config: it could change the output path or the format.
    cmd.arg("--ignore-config")
        .arg("--no-playlist")
        .arg("--no-warnings")
        .arg("--no-simulate")
        .arg("--concurrent-fragments")
        .arg("4")
        .arg("-f")
        .arg(YTDLP_AUDIO_FORMAT)
        .arg("-S")
        .arg(quality.format_sort())
        .arg("--print")
        .arg(YTDLP_PRINT_FORMAT)
        .arg("--print")
        .arg("after_move:filepath")
        .arg("-o")
        .arg(&output_template);

    if let Some(extractor_args) = player_client_extractor_args(use_fallback_client) {
        cmd.arg("--extractor-args").arg(extractor_args);
    }

    if let Some(cookies) = cookies_path {
        if tokio::fs::metadata(cookies).await.is_ok() {
            cmd.arg("--cookies").arg(cookies);
        }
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
            ProviderError::Network(YTDLP_TIMEOUT_MESSAGE.to_string())
        })?
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                ProviderError::ToolMissing(format!(
                    "yt-dlp is not installed. Install it in {TOOLS_SETTINGS_HINT} to stream YouTube Music."
                ))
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
    if started.elapsed() >= SLOW_RESOLVE_WARN {
        tracing::warn!(
            video_id,
            fallback = use_fallback_client,
            elapsed_ms,
            "yt-dlp download was slow (YouTube may have made the client wait)"
        );
    } else {
        tracing::info!(
            video_id,
            fallback = use_fallback_client,
            elapsed_ms,
            "yt-dlp download finished"
        );
    }

    let cache_dir = cache_dir.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let stdout = String::from_utf8_lossy(&output.stdout);
        register_download(&cache_dir, &safe_id, &stdout, quality)
    })
    .await
    .map_err(|e| ProviderError::Internal(format!("Reading the download failed: {e}")))?
}

/// Finds the file yt-dlp wrote and records its details next to it. Blocking.
fn register_download(
    cache_dir: &Path,
    safe_id: &str,
    stdout: &str,
    quality: StreamQuality,
) -> Result<ResolvedStream, ProviderError> {
    let lines: Vec<&str> = stdout
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let parsed_meta = lines.iter().find_map(|l| parse_ytdlp_print_meta(l));
    // Only a file inside the cache counts: the printed path comes from a subprocess output.
    let printed_path = lines
        .iter()
        .rev()
        .map(PathBuf::from)
        .find(|p| crate::shared::is_file_inside_dir(cache_dir, p));

    let final_path = printed_path
        .or_else(|| cache::find_cached_audio_file(cache_dir, safe_id))
        .ok_or_else(|| {
            ProviderError::NotFound(
                "yt-dlp finished without writing a playable audio file.".to_string(),
            )
        })?;

    let merged_sidecar = match (cache::read_sidecar_meta(cache_dir, safe_id), parsed_meta) {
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
            existing.format_id = fresh.format_id;
            Some(existing)
        }
        (None, Some(fresh)) => Some(fresh),
        (existing, None) => existing,
    };
    // A new download is a new file: record its tier and drop the old file's loudness analysis.
    let merged_sidecar = merged_sidecar.map(|mut sc| {
        sc.quality = Some(quality);
        sc.track_gain_db = None;
        sc.track_peak = None;
        sc
    });
    if let Some(ref sc) = merged_sidecar {
        cache::write_sidecar_meta(cache_dir, safe_id, sc);
    }

    path_to_resolved_stream(&final_path, merged_sidecar.as_ref())
}

pub async fn run_ytdlp_download(
    runner: Option<&dyn YtDlpRunner>,
    request: &YtDlpRequest<'_>,
) -> Result<ResolvedStream, ProviderError> {
    match runner {
        Some(r) => r.resolve_audio_stream(request).await,
        None => DefaultYtDlpRunner.resolve_audio_stream(request).await,
    }
}

/// Settings location shown in tool-related messages (the External tools tab).
pub const TOOLS_SETTINGS_HINT: &str = "Settings → External tools";

/// Returns the YouTube warning for missing external tools, given what the host found.
pub fn detect_ytdlp_tool_limitation(
    has_ytdlp: bool,
    has_js_runtime: bool,
) -> Option<ProviderLimitation> {
    if !has_ytdlp {
        return Some(ProviderLimitation {
            severity: LimitationSeverity::Warning,
            summary: format!(
                "yt-dlp is not installed. Install it in {TOOLS_SETTINGS_HINT} to stream YouTube Music."
            ),
        });
    }
    if !has_js_runtime {
        return Some(ProviderLimitation {
            severity: LimitationSeverity::Warning,
            summary: format!(
                "No JavaScript runtime was found for yt-dlp, so some YouTube Music tracks may fail to load. Install Deno in {TOOLS_SETTINGS_HINT}."
            ),
        });
    }
    None
}
