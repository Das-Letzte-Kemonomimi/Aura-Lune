//! Shared `yt-dlp` subprocess runner, PATH runtime detection, and audio metadata parsing.

use super::cache::{self, CachedProviderSidecar};
use super::quality::{StreamQuality, YTDLP_AUDIO_FORMAT};
use super::ytdlp_meta::{YTDLP_PRINT_FORMAT, parse_ytdlp_print_meta, path_to_resolved_stream};
use crate::ProviderError;
use crate::model::{LimitationSeverity, ProviderLimitation, ResolvedStream};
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

/// Host hook so `src-tauri` can spawn `yt-dlp` via `platform::env::ytdlp_tokio_command` (AppImage-safe).
#[async_trait]
pub trait YtDlpRunner: Send + Sync {
    async fn resolve_audio_stream(
        &self,
        request: &YtDlpRequest<'_>,
    ) -> Result<ResolvedStream, ProviderError>;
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
    let sidecar = cache::read_sidecar_meta(cache_dir, &safe_id).unwrap_or_default();
    if !sidecar.quality.unwrap_or_default().satisfies(min_quality) {
        return None;
    }
    cache::touch_cache_file_if_stale(&existing, CACHE_TOUCH_MIN_AGE);
    path_to_resolved_stream(&existing, sidecar).ok()
}

pub fn classify_ytdlp_error(stderr: &str) -> ProviderError {
    let msg = stderr.trim();
    if msg.is_empty() {
        return ProviderError::Network(
            "yt-dlp could not download a playable audio stream.".to_string(),
        );
    }
    let lower = msg.to_ascii_lowercase();
    let mentions = |causes: &[&str]| causes.iter().any(|cause| lower.contains(cause));
    if mentions(&[
        "sign in to confirm you",
        "not a bot",
        "cookies are required",
        "login required",
    ]) {
        return ProviderError::Auth(
            "YouTube requested account verification for this track. Sign in to YouTube Music in Settings -> Providers (or refresh your cookies)."
                .to_string(),
        );
    }
    if mentions(&[
        "signature extraction failed",
        "nsig extraction failed",
        "only images are available",
        "requested format is not available",
        "javascript runtime",
    ]) {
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
    let dir = request.cache_dir.to_path_buf();
    let safe_id = cache::sanitize_cache_id(request.video_id);
    let quality = request.quality;
    // A file left over from a lower quality tier (or a failed client) would make yt-dlp report
    // "already downloaded" and keep it, mislabelled with the new tier.
    let (cache_dir, id) = (dir.clone(), safe_id.clone());
    tokio::task::spawn_blocking(move || cache::remove_cached_audio_files(&cache_dir, &id))
        .await
        .map_err(|e| ProviderError::Internal(format!("Cache cleanup failed: {e}")))?;
    tokio::fs::create_dir_all(&dir).await.map_err(|e| {
        ProviderError::Internal(format!(
            "Failed to create YouTube audio cache directory: {e}"
        ))
    })?;

    // Never the user's own yt-dlp config: it could change the output path or the format.
    cmd.args(["--ignore-config", "--no-playlist", "--no-warnings"])
        .args(["--no-simulate", "--concurrent-fragments", "4"])
        .args(["-f", YTDLP_AUDIO_FORMAT, "-S", &quality.format_sort()])
        .args(["--print", YTDLP_PRINT_FORMAT])
        .args(["--print", "after_move:filepath", "-o"])
        .arg(dir.join(format!("{safe_id}.%(ext)s")));
    if let Some(extractor_args) = player_client_extractor_args(request.use_fallback_client) {
        cmd.args(["--extractor-args", &extractor_args]);
    }
    if let Some(cookies) = request.cookies_path
        && tokio::fs::metadata(cookies).await.is_ok()
    {
        cmd.arg("--cookies").arg(cookies);
    }
    cmd.args(["--", request.watch_url]);

    let output = run_timed(cmd, request).await?;
    if !output.status.success() {
        return Err(classify_ytdlp_error(&String::from_utf8_lossy(
            &output.stderr,
        )));
    }
    tokio::task::spawn_blocking(move || {
        let stdout = String::from_utf8_lossy(&output.stdout);
        register_download(&dir, &safe_id, &stdout, quality)
    })
    .await
    .map_err(|e| ProviderError::Internal(format!("Reading the download failed: {e}")))?
}

/// Waits for yt-dlp to end, for a limited time, and logs how long it took.
async fn run_timed(
    mut cmd: tokio::process::Command,
    request: &YtDlpRequest<'_>,
) -> Result<std::process::Output, ProviderError> {
    let started = std::time::Instant::now();
    let output = tokio::time::timeout(YTDLP_RESOLVE_TIMEOUT, cmd.kill_on_drop(true).output()).await;
    let elapsed = started.elapsed();
    let (is_suspicious, outcome) = match &output {
        Err(_) => (true, "timed out"),
        Ok(Ok(output)) if output.status.success() => {
            if elapsed >= SLOW_RESOLVE_WARN {
                (true, "was slow (YouTube may have made the client wait)")
            } else {
                (false, "finished")
            }
        }
        Ok(_) => (false, "failed"),
    };
    let (video_id, fallback) = (request.video_id, request.use_fallback_client);
    let elapsed_ms = elapsed.as_millis() as u64;
    if is_suspicious {
        tracing::warn!(video_id, fallback, elapsed_ms, "yt-dlp download {outcome}");
    } else {
        tracing::info!(video_id, fallback, elapsed_ms, "yt-dlp download {outcome}");
    }
    output
        .map_err(|_| ProviderError::Network(YTDLP_TIMEOUT_MESSAGE.to_string()))?
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => missing_ytdlp(),
            _ => ProviderError::Internal(format!("Failed to start yt-dlp: {e}")),
        })
}

fn missing_ytdlp() -> ProviderError {
    ProviderError::ToolMissing(format!(
        "yt-dlp is not installed. Install it in {TOOLS_SETTINGS_HINT} to stream YouTube Music."
    ))
}

/// Finds the file yt-dlp wrote and records its details next to it. Blocking.
fn register_download(
    cache_dir: &Path,
    safe_id: &str,
    stdout: &str,
    quality: StreamQuality,
) -> Result<ResolvedStream, ProviderError> {
    let lines = stdout.lines().map(str::trim).filter(|l| !l.is_empty());
    // Only a file inside the cache counts: the printed path comes from a subprocess output.
    let final_path = lines
        .clone()
        .rev()
        .map(PathBuf::from)
        .find(|path| crate::shared::is_file_inside_dir(cache_dir, path))
        .or_else(|| cache::find_cached_audio_file(cache_dir, safe_id))
        .ok_or_else(|| {
            ProviderError::NotFound(
                "yt-dlp finished without writing a playable audio file.".to_string(),
            )
        })?;

    // The names may have been looked up already. What describes the file itself is new, and the
    // loudness analysis of an older file goes.
    let fresh = lines
        .clone()
        .find_map(parse_ytdlp_print_meta)
        .unwrap_or_default();
    let sidecar = cache::update_sidecar_meta(cache_dir, safe_id, |known| CachedProviderSidecar {
        title: known.title.or(fresh.title),
        artist: known.artist.or(fresh.artist),
        album: known.album.or(fresh.album),
        duration_ms: known.duration_ms.or(fresh.duration_ms),
        cover_url: known.cover_url.or(fresh.cover_url),
        codec: fresh.codec.or(known.codec),
        bitrate_kbps: fresh.bitrate_kbps.or(known.bitrate_kbps),
        sample_rate_hz: fresh.sample_rate_hz.or(known.sample_rate_hz),
        format_id: fresh.format_id,
        quality: Some(quality),
        track_gain_db: None,
        track_peak: None,
    });
    path_to_resolved_stream(&final_path, sidecar)
}

pub(super) async fn run_ytdlp_download(
    runner: Option<&dyn YtDlpRunner>,
    request: &YtDlpRequest<'_>,
) -> Result<ResolvedStream, ProviderError> {
    match runner {
        Some(runner) => runner.resolve_audio_stream(request).await,
        None => Err(missing_ytdlp()),
    }
}

/// Settings location shown in tool-related messages (the External tools tab).
pub const TOOLS_SETTINGS_HINT: &str = "Settings → External tools";

/// Returns the YouTube warning for missing external tools, given what the host found.
pub fn detect_ytdlp_tool_limitation(
    has_ytdlp: bool,
    has_js_runtime: bool,
) -> Option<ProviderLimitation> {
    let summary = match (has_ytdlp, has_js_runtime) {
        (true, true) => return None,
        (false, _) => format!(
            "yt-dlp is not installed. Install it in {TOOLS_SETTINGS_HINT} to stream YouTube Music."
        ),
        (true, false) => format!(
            "No JavaScript runtime was found for yt-dlp, so some YouTube Music tracks may fail to load. Install Deno in {TOOLS_SETTINGS_HINT}."
        ),
    };
    Some(ProviderLimitation {
        severity: LimitationSeverity::Warning,
        summary,
    })
}
