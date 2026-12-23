//! Custom `auralune-media` URI scheme protocol for serving covers and theme wallpapers.
//!
//! URLs carry only database IDs or SHA-256 content hashes (never filesystem paths):
//! - `auralune-media://localhost/cover/album/{album_id}?s={256|768}&v={ver}`
//! - `auralune-media://localhost/cover/track/{track_id}?s={256|768}&v={ver}`
//! - `auralune-media://localhost/cover/current?s={256|768}&v={ver}`
//! - `auralune-media://localhost/bg/{sha256}.{ext}`
//! - `auralune-media://localhost/radio-cover/{sha256}.{ext}`
//! - `auralune-media://localhost/playlist-cover/{sha256}.{ext}`
//! - `auralune-media://localhost/audio/track/{track_id}` (the Recap soundtrack; Range requests, read-only)

use crate::commands::paths::{media_mime_for_ext, AUDIO_EXTENSIONS, BACKGROUND_EXTENSIONS};
use crate::media_cache::{
    fnv64, run_wallpaper_job, screen_size, wallpaper_variant, with_thumbnail, CoverSource,
    PruneGate,
};
use crate::AppState;
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{OnceLock, RwLock, Weak};
use std::time::{Duration, Instant};
use tauri::http::{header, Method, Request, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};
use tracing::debug;

pub const MEDIA_SCHEME: &str = "auralune-media";
pub const MEDIA_HOST: &str = "localhost";
pub const MEDIA_ORIGIN_UNIX: &str = "auralune-media://localhost";
pub const MEDIA_ORIGIN_WINDOWS: &str = "https://auralune-media.localhost";
pub const DEFAULT_COVER_SIZE: u32 = 256;
pub const LARGE_COVER_SIZE: u32 = 768;

/// Platform media protocol origin (`auralune-media://localhost` on Unix,
/// `https://auralune-media.localhost` on Windows WebView2 with `useHttpsScheme: true`).
pub const fn media_origin() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        MEDIA_ORIGIN_WINDOWS
    }
    #[cfg(not(target_os = "windows"))]
    {
        MEDIA_ORIGIN_UNIX
    }
}

/// Whether `url` uses the app's custom media protocol on any supported OS.
pub fn is_media_url(url: &str) -> bool {
    url.starts_with("auralune-media://") || url.starts_with("https://auralune-media.localhost/")
}

const CACHE_CONTROL_IMMUTABLE: &str = "public, max-age=31536000, immutable";
/// Audio can change on disk (tag edits, replaced files), so it is never cached as immutable.
const CACHE_CONTROL_AUDIO: &str = "no-cache";
/// Largest slice of an audio file served per request; the WebView asks for the rest with `Range`.
pub const AUDIO_CHUNK_BYTES: u64 = 2 * 1024 * 1024;
/// Largest image answered whole (`200`) to a request without `Range`. A wallpaper or cover has to
/// arrive complete, so this is generous; anything bigger, and every video, goes out in chunks.
pub const MAX_FULL_IMAGE_BYTES: u64 = 64 * 1024 * 1024;

static APP_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();
static COVER_GENERATIONS: OnceLock<RwLock<HashMap<i64, u64>>> = OnceLock::new();
static NEXT_COVER_GEN: AtomicU64 = AtomicU64::new(1);

/// Records the resolved app data directory so protocol handlers can locate `backgrounds/`.
pub fn init_app_data_dir(dir: PathBuf) {
    let _ = APP_DATA_DIR.set(dir);
}

/// Directory storing content-addressed wallpaper images and videos.
pub fn backgrounds_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("backgrounds")
}

/// Directory storing content-addressed custom radio station cover images.
pub fn radio_covers_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("radio-covers")
}

/// Directory storing content-addressed custom playlist cover images.
pub fn playlist_covers_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("playlist-covers")
}

/// Directory storing cached remote provider cover artwork (e.g. Navidrome).
pub fn provider_covers_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("provider-covers")
}

/// Bumps the session cache-buster generation for an album whose cover file was overwritten.
pub fn bump_album_cover_version(album_id: i64) -> u64 {
    let gen = NEXT_COVER_GEN.fetch_add(1, Ordering::Relaxed);
    let map = COVER_GENERATIONS.get_or_init(Default::default);
    if let Ok(mut guard) = map.write() {
        guard.insert(album_id, gen);
    }
    gen
}

fn current_album_generation(album_id: i64) -> Option<u64> {
    let map = COVER_GENERATIONS.get()?;
    map.read().ok()?.get(&album_id).copied()
}

/// Builds an I/O-free media URL (or passes through an HTTP(S) URL) for an album cover.
pub fn album_cover_url(album_id: i64, cover_path: &str) -> String {
    if cover_path.starts_with("http://") || cover_path.starts_with("https://") {
        return cover_path.to_string();
    }
    let hash = fnv64(cover_path);
    let origin = media_origin();
    match current_album_generation(album_id) {
        Some(gen) => {
            format!("{origin}/cover/album/{album_id}?s={DEFAULT_COVER_SIZE}&v={hash:016x}-{gen}")
        }
        None => {
            format!("{origin}/cover/album/{album_id}?s={DEFAULT_COVER_SIZE}&v={hash:016x}")
        }
    }
}

/// Optional wrapper around [`album_cover_url`] that filters empty DB strings.
pub fn album_cover_url_opt(album_id: i64, cover_path: &str) -> Option<String> {
    if cover_path.trim().is_empty() {
        None
    } else {
        Some(album_cover_url(album_id, cover_path))
    }
}

/// Builds a media URL for a library track's embedded or folder artwork.
pub fn track_cover_url(track_id: i64, version: &str) -> String {
    format!(
        "{}/cover/track/{track_id}?s={DEFAULT_COVER_SIZE}&v={version}",
        media_origin()
    )
}

/// Builds a media URL for the audio engine's currently loaded non-library track artwork.
pub fn current_cover_url(version: &str) -> String {
    format!(
        "{}/cover/current?s={DEFAULT_COVER_SIZE}&v={version}",
        media_origin()
    )
}

/// Builds a media URL for a content-addressed background file in `app_data/backgrounds/`.
pub fn background_url(file_name: &str) -> String {
    format!("{}/bg/{file_name}", media_origin())
}

/// Builds a media URL for a content-addressed custom radio station cover in `app_data/radio-covers/`.
pub fn radio_cover_url(file_name: &str) -> String {
    format!("{}/radio-cover/{file_name}", media_origin())
}

/// Builds a media URL for a content-addressed custom playlist cover in `app_data/playlist-covers/`.
pub fn playlist_cover_url(file_name: &str) -> String {
    format!("{}/playlist-cover/{file_name}", media_origin())
}

/// Validates a content-addressed playlist cover filename (`{sha256}.{ext}`).
pub fn is_valid_playlist_cover_filename(file_name: &str) -> bool {
    is_valid_hashed_filename(file_name, crate::commands::paths::IMAGE_EXTENSIONS)
}

/// Parsed route targets accepted by the `auralune-media` protocol.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MediaRoute {
    AlbumCover {
        album_id: i64,
        size: u32,
    },
    TrackCover {
        track_id: i64,
        size: u32,
    },
    CurrentCover {
        size: u32,
    },
    Background {
        file_name: String,
    },
    RadioCover {
        file_name: String,
    },
    PlaylistCover {
        file_name: String,
    },
    ProviderCover {
        provider_id: String,
        cover_id: String,
    },
    TrackAudio {
        track_id: i64,
    },
}

/// Inclusive HTTP byte range `[start, end]`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
}

fn parse_cover_size(query: Option<&str>) -> Option<u32> {
    let Some(q) = query else {
        return Some(DEFAULT_COVER_SIZE);
    };
    for pair in q.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (key, val) = pair.split_once('=').unwrap_or((pair, ""));
        if key == "s" {
            return match val {
                "256" => Some(256),
                "768" => Some(768),
                _ => None,
            };
        }
    }
    Some(DEFAULT_COVER_SIZE)
}

fn is_valid_hashed_filename(name: &str, allowed_extensions: &[&str]) -> bool {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return false;
    }
    let Some((stem, ext)) = name.split_once('.') else {
        return false;
    };
    // Single extension only, safe token stem, allow-listed media format.
    !ext.contains('.')
        && domain::paths::is_safe_file_token(stem)
        && allowed_extensions
            .iter()
            .any(|allowed| allowed.eq_ignore_ascii_case(ext))
}

/// Pure route parser for `auralune-media://localhost/...`, `https://auralune-media.localhost/...`,
/// or `/path?query` URIs.
pub fn parse_media_route(raw: &str) -> Option<MediaRoute> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\\') || trimmed.contains("..") {
        return None;
    }

    let path_and_query = if let Some(rest) = trimmed.strip_prefix(&format!("{MEDIA_SCHEME}://")) {
        let (_, path_part) = rest.split_once('/')?;
        path_part
    } else if let Some(rest) = trimmed.strip_prefix("https://auralune-media.localhost/") {
        rest
    } else if trimmed.contains("://") {
        // Reject unknown schemes (including plain http://auralune-media.localhost/).
        return None;
    } else {
        trimmed.trim_start_matches('/')
    };

    let (path, query) = match path_and_query.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (path_and_query, None),
    };

    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    match segments.as_slice() {
        ["cover", "album", id_str] => {
            let album_id = id_str.parse::<i64>().ok().filter(|&id| id > 0)?;
            let size = parse_cover_size(query)?;
            Some(MediaRoute::AlbumCover { album_id, size })
        }
        ["cover", "track", id_str] => {
            let track_id = id_str.parse::<i64>().ok().filter(|&id| id > 0)?;
            let size = parse_cover_size(query)?;
            Some(MediaRoute::TrackCover { track_id, size })
        }
        ["cover", "current"] => {
            let size = parse_cover_size(query)?;
            Some(MediaRoute::CurrentCover { size })
        }
        ["bg", file_name] => {
            if !is_valid_hashed_filename(file_name, BACKGROUND_EXTENSIONS) {
                return None;
            }
            Some(MediaRoute::Background {
                file_name: (*file_name).to_string(),
            })
        }
        ["audio", "track", id_str] => {
            let track_id = id_str.parse::<i64>().ok().filter(|&id| id > 0)?;
            Some(MediaRoute::TrackAudio { track_id })
        }
        ["radio-cover", file_name] => {
            if !is_valid_hashed_filename(file_name, crate::commands::paths::IMAGE_EXTENSIONS) {
                return None;
            }
            Some(MediaRoute::RadioCover {
                file_name: (*file_name).to_string(),
            })
        }
        ["playlist-cover", file_name] => {
            if !is_valid_playlist_cover_filename(file_name) {
                return None;
            }
            Some(MediaRoute::PlaylistCover {
                file_name: (*file_name).to_string(),
            })
        }
        ["provider-cover", provider_id, encoded_id] => {
            if provider_id.is_empty()
                || !provider_id
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            {
                return None;
            }
            let cover_id = providers::decode_uri_segment(encoded_id)?;
            if cover_id.trim().is_empty() || cover_id.contains('\\') || cover_id.contains("..") {
                return None;
            }
            Some(MediaRoute::ProviderCover {
                provider_id: (*provider_id).to_string(),
                cover_id,
            })
        }
        _ => None,
    }
}

/// Parses an HTTP `Range: bytes=...` header against a file of `total_len` bytes.
pub fn parse_range(header_val: &str, total_len: u64) -> Option<ByteRange> {
    if total_len == 0 {
        return None;
    }
    let spec = header_val.trim().strip_prefix("bytes=")?.trim();
    if spec.is_empty() || spec.contains(',') {
        return None;
    }
    let (start_str, end_str) = spec.split_once('-')?;
    let start_str = start_str.trim();
    let end_str = end_str.trim();

    if start_str.is_empty() {
        let suffix: u64 = end_str.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total_len.saturating_sub(suffix);
        return Some(ByteRange {
            start,
            end: total_len - 1,
        });
    }

    let start: u64 = start_str.parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_str.is_empty() {
        total_len - 1
    } else {
        let parsed_end: u64 = end_str.parse().ok()?;
        if parsed_end < start {
            return None;
        }
        parsed_end.min(total_len - 1)
    };

    Some(ByteRange { start, end })
}

/// Resolves the audio engine's currently loaded local file path, ignoring URLs and raw UI paths.
pub fn engine_local_track_path(engine: &audio_engine::AudioEngine) -> Option<PathBuf> {
    let raw_uri = engine
        .current_uri()
        .filter(|u| !u.starts_with("stem"))
        .or_else(|| engine.original_track_uri())
        .or_else(|| engine.current_item().map(|item| item.uri))?;

    if raw_uri.starts_with("http://") || raw_uri.starts_with("https://") {
        return None;
    }
    Some(audio_engine::uri::local_path(&raw_uri))
}

fn content_type_for_path(path: &Path) -> &'static str {
    path.extension()
        .and_then(|e| e.to_str())
        .and_then(media_mime_for_ext)
        .unwrap_or("image/jpeg")
}

fn response_404() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

/// The caller's copy, named by `etag`, is still the current one.
fn response_304(etag: &str, cache_control: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::NOT_MODIFIED)
        .header(header::ETAG, etag)
        .header(header::CACHE_CONTROL, cache_control)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

/// Whether an `If-None-Match` header names `etag`.
pub fn etag_matches(if_none_match: Option<&str>, etag: &str) -> bool {
    if_none_match.is_some_and(|header| {
        header
            .split(',')
            .map(|tag| tag.trim().trim_start_matches("W/"))
            .any(|tag| tag == "*" || tag == etag)
    })
}

/// Version of a file the user can change: its size and modification time.
fn file_etag(meta: &std::fs::Metadata) -> String {
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |since| since.as_millis());
    format!("\"{:x}-{modified_ms:x}\"", meta.len())
}

/// Version of a file in one of the app's caches. Its name is a fingerprint of the source; its
/// modification time only records the last use.
fn cache_file_etag(path: &Path, len: u64) -> String {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    format!("\"{len:x}-{:x}\"", fnv64(&name))
}

/// Answers with a cover from one of the app's caches.
fn serve_cover_file(
    path: &Path,
    if_none_match: Option<&str>,
    head_only: bool,
) -> Option<Response<Vec<u8>>> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let etag = cache_file_etag(path, len);
    if etag_matches(if_none_match, &etag) {
        return Some(response_304(&etag, CACHE_CONTROL_IMMUTABLE));
    }
    let mut body = Vec::new();
    if !head_only {
        body.reserve_exact(len as usize);
        file.read_to_end(&mut body).ok()?;
    }
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type_for_path(path))
        .header(header::CACHE_CONTROL, CACHE_CONTROL_IMMUTABLE)
        .header(header::ETAG, etag)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .header(header::CONTENT_LENGTH, len.to_string())
        .body(body)
        .ok()
}

fn response_405() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::METHOD_NOT_ALLOWED)
        .header(header::ALLOW, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn response_416(total_len: u64) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::RANGE_NOT_SATISFIABLE)
        .header(header::CONTENT_RANGE, format!("bytes */{total_len}"))
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

/// Builds a CORS preflight response for `OPTIONS` requests against `auralune-media`.
pub fn response_options() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::NO_CONTENT)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range, Content-Type")
        .header(header::ACCESS_CONTROL_MAX_AGE, "86400")
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

/// Covers and the Recap soundtrack are loaded with `crossOrigin="anonymous"` so the Recap can draw
/// them on a canvas (share card) and feed them to an `AnalyserNode` without tainting either. The
/// scheme is only reachable from inside the app's own WebView, so a wildcard exposes nothing.
const ALLOW_ANY_ORIGIN: &str = "*";

fn audio_mime_for_path(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    match ext.as_str() {
        "flac" => "audio/flac",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "opus" => "audio/ogg; codecs=opus",
        "wav" => "audio/wav",
        "m4a" | "aac" | "alac" => "audio/mp4",
        "aiff" | "aif" => "audio/aiff",
        _ => "application/octet-stream",
    }
}

/// The byte range to answer for an audio request: the asked range (or the whole file when none
/// was asked), capped at [`AUDIO_CHUNK_BYTES`]. `None` when the asked range cannot be satisfied.
pub fn audio_chunk_range(range_header: Option<&str>, total_len: u64) -> Option<ByteRange> {
    if total_len == 0 {
        return None;
    }
    let asked = match range_header {
        Some(rh) => parse_range(rh, total_len)?,
        None => ByteRange {
            start: 0,
            end: total_len - 1,
        },
    };
    let end = asked.end.min(asked.start + AUDIO_CHUNK_BYTES - 1);
    Some(ByteRange {
        start: asked.start,
        end,
    })
}

/// Serves a slice of a library audio file (already resolved from the database by track id).
/// Always answers `206 Partial Content`, so a long hi-res file is never read into memory at once.
pub fn serve_audio_file(
    path: &Path,
    range_header: Option<&str>,
    if_none_match: Option<&str>,
    head_only: bool,
) -> Response<Vec<u8>> {
    let Ok(resolved) = crate::commands::paths::ensure_readable(path, AUDIO_EXTENSIONS) else {
        return response_404();
    };
    let Ok(mut file) = File::open(&resolved) else {
        return response_404();
    };
    let Ok(meta) = file.metadata() else {
        return response_404();
    };
    let etag = file_etag(&meta);
    if etag_matches(if_none_match, &etag) {
        return response_304(&etag, CACHE_CONTROL_AUDIO);
    }
    let total_len = meta.len();
    let Some(range) = audio_chunk_range(range_header, total_len) else {
        return response_416(total_len);
    };
    let chunk_len = range.end - range.start + 1;
    let (actual_len, actual_end, body) = if head_only {
        (chunk_len as usize, range.end, Vec::new())
    } else {
        if file.seek(SeekFrom::Start(range.start)).is_err() {
            return response_404();
        }
        let mut buf = Vec::with_capacity(chunk_len as usize);
        if (&mut file).take(chunk_len).read_to_end(&mut buf).is_err() || buf.is_empty() {
            return response_404();
        }
        let actual_end = range.start + (buf.len() as u64) - 1;
        (buf.len(), actual_end, buf)
    };
    Response::builder()
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::CONTENT_TYPE, audio_mime_for_path(&resolved))
        .header(header::CACHE_CONTROL, CACHE_CONTROL_AUDIO)
        .header(header::ETAG, etag)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .header(
            header::CONTENT_RANGE,
            format!("bytes {}-{actual_end}/{total_len}", range.start),
        )
        .header(header::CONTENT_LENGTH, actual_len.to_string())
        .body(body)
        .unwrap_or_else(|_| response_404())
}

fn response_bytes_with_cache(
    status: StatusCode,
    content_type: &str,
    cache_control: &str,
    bytes: Vec<u8>,
    head_only: bool,
) -> Response<Vec<u8>> {
    let len = bytes.len();
    let body = if head_only { Vec::new() } else { bytes };
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CACHE_CONTROL, cache_control)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .header(header::CONTENT_LENGTH, len.to_string())
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

/// Where the cover of an album, a library track or the loaded file comes from, best first.
async fn cover_sources(state: &AppState, route: &MediaRoute) -> Option<Vec<CoverSource>> {
    let is_local = |cover: &String| {
        !cover.trim().is_empty() && !cover.starts_with("http://") && !cover.starts_with("https://")
    };
    match route {
        MediaRoute::AlbumCover { album_id, .. } => {
            let album = state.db.get_album_by_id(*album_id).await.ok().flatten()?;
            let cover = album.cover_path.filter(is_local)?;
            Some(vec![CoverSource::Image(audio_engine::uri::local_path(
                &cover,
            ))])
        }
        MediaRoute::TrackCover { track_id, .. } => {
            let track = state.db.get_track_by_id(*track_id).await.ok().flatten()?;
            let album = match track.album_id {
                Some(album_id) => state.db.get_album_by_id(album_id).await.ok().flatten(),
                None => None,
            };
            let album_cover = album.and_then(|album| album.cover_path).filter(is_local);
            Some(
                album_cover
                    .map(|cover| CoverSource::Image(audio_engine::uri::local_path(&cover)))
                    .into_iter()
                    .chain([CoverSource::Audio(audio_engine::uri::local_path(
                        &track.path,
                    ))])
                    .collect(),
            )
        }
        MediaRoute::CurrentCover { .. } => {
            let state = state.clone();
            let path = tokio::task::spawn_blocking(move || engine_local_track_path(&state.engine))
                .await
                .ok()
                .flatten()?;
            Some(vec![CoverSource::Audio(path)])
        }
        _ => None,
    }
}

/// Resolves a cover [`MediaRoute`] to its cached thumbnail file path at `size` (`256` or `768`).
pub async fn resolve_cover_thumbnail_path(
    state: &AppState,
    route: &MediaRoute,
    size_override: Option<u32>,
) -> Option<PathBuf> {
    match route {
        MediaRoute::AlbumCover { size, .. }
        | MediaRoute::TrackCover { size, .. }
        | MediaRoute::CurrentCover { size } => {
            let sources = cover_sources(state, route).await?;
            with_thumbnail(sources, size_override.unwrap_or(*size), Path::to_path_buf).await
        }
        MediaRoute::Background { .. } | MediaRoute::TrackAudio { .. } => None,
        MediaRoute::RadioCover { file_name } => {
            let data_dir = APP_DATA_DIR.get()?.clone();
            let candidate = radio_covers_dir(&data_dir).join(file_name);
            tauri::async_runtime::spawn_blocking(move || {
                crate::commands::paths::ensure_readable(
                    &candidate,
                    crate::commands::paths::IMAGE_EXTENSIONS,
                )
                .ok()
            })
            .await
            .ok()
            .flatten()
        }
        MediaRoute::PlaylistCover { file_name } => {
            let data_dir = APP_DATA_DIR.get()?.clone();
            let candidate = playlist_covers_dir(&data_dir).join(file_name);
            tauri::async_runtime::spawn_blocking(move || {
                crate::commands::paths::ensure_readable(
                    &candidate,
                    crate::commands::paths::IMAGE_EXTENSIONS,
                )
                .ok()
            })
            .await
            .ok()
            .flatten()
        }
        MediaRoute::ProviderCover {
            provider_id,
            cover_id,
        } => resolve_provider_cover_path(state, provider_id, cover_id).await,
    }
}

async fn acquire_provider_cover_lock(key: &str) -> std::sync::Arc<tokio::sync::Mutex<()>> {
    static LOCKS: OnceLock<tokio::sync::Mutex<HashMap<String, Weak<tokio::sync::Mutex<()>>>>> =
        OnceLock::new();
    let map = LOCKS.get_or_init(|| tokio::sync::Mutex::new(HashMap::new()));
    let mut guard = map.lock().await;
    guard.retain(|_, weak| weak.strong_count() > 0);
    if let Some(existing) = guard.get(key).and_then(Weak::upgrade) {
        return existing;
    }
    let fresh = std::sync::Arc::new(tokio::sync::Mutex::new(()));
    guard.insert(key.to_string(), std::sync::Arc::downgrade(&fresh));
    fresh
}

fn find_cached_provider_cover(dir: &Path, hash: &str) -> Option<PathBuf> {
    for ext in ["jpg", "png", "webp", "gif"] {
        let candidate = dir.join(format!("{hash}.{ext}"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// Limits how often the provider covers are measured against their budget.
static PROVIDER_COVER_PRUNE: PruneGate = PruneGate::new(20, Duration::from_secs(30));

/// A stored provider cover, marked as just used.
async fn use_cached_provider_cover(dir: &Path, hash: &str) -> Option<PathBuf> {
    let (dir, hash) = (dir.to_path_buf(), hash.to_string());
    tokio::task::spawn_blocking(move || {
        let cached = find_cached_provider_cover(&dir, &hash)?;
        providers::youtube::cache::touch_cache_file_if_stale(&cached, Duration::from_secs(300));
        Some(cached)
    })
    .await
    .ok()
    .flatten()
}

async fn resolve_provider_cover_path(
    state: &AppState,
    provider_id: &str,
    cover_id: &str,
) -> Option<PathBuf> {
    let data_dir = APP_DATA_DIR
        .get()
        .cloned()
        .unwrap_or_else(|| state.providers.data_dir.clone());
    let dir = provider_covers_dir(&data_dir);
    let key = format!("{provider_id}:{cover_id}");
    let hash = format!("{:016x}", fnv64(&key));

    if let Some(cached) = use_cached_provider_cover(&dir, &hash).await {
        return Some(cached);
    }

    let lock = acquire_provider_cover_lock(&hash).await;
    let _singleflight = lock.lock().await;
    if let Some(cached) = use_cached_provider_cover(&dir, &hash).await {
        return Some(cached);
    }

    let registry = crate::commands::integrations::search::current_registry(state).await;
    let provider = registry.get(provider_id).ok()?;
    let (bytes, mime) = provider.fetch_cover_bytes(cover_id).await.ok()?;
    if bytes.is_empty() || (bytes.len() as u64) > metadata::MAX_COVER_BYTES {
        return None;
    }
    let normalized_mime = mime.split(';').next().unwrap_or("image/jpeg").trim();
    let ext = match normalized_mime {
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => "jpg",
    };
    let target = dir.join(format!("{hash}.{ext}"));
    static COVER_SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = COVER_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_target = dir.join(format!("{hash}.{ext}.tmp.{}.{seq}", std::process::id()));
    let max_bytes = crate::commands::integrations::search::cache_meta::max_bytes_for_mb(
        state.providers.cache_max_mb.load(Ordering::Relaxed),
    );
    let cover_budget =
        crate::commands::integrations::search::cache_meta::cover_cache_budget_bytes(max_bytes);
    tauri::async_runtime::spawn_blocking(move || {
        let _ = std::fs::create_dir_all(&dir);
        if std::fs::write(&tmp_target, &bytes).is_err() {
            let _ = std::fs::remove_file(&tmp_target);
            return None;
        }
        if std::fs::rename(&tmp_target, &target).is_err() {
            let _ = std::fs::remove_file(&tmp_target);
            return None;
        }
        if PROVIDER_COVER_PRUNE.note_write(Instant::now()) {
            providers::youtube::cache::prune_files_to_budget(&dir, Some(&target), cover_budget);
        }
        Some(target)
    })
    .await
    .ok()
    .flatten()
}

async fn fetch_uncached_provider_cover(
    state: &AppState,
    provider_id: &str,
    cover_id: &str,
) -> Option<(Vec<u8>, String)> {
    let key = format!("nocache:{provider_id}:{cover_id}");
    let lock = acquire_provider_cover_lock(&key).await;
    let _singleflight = lock.lock().await;
    let registry = crate::commands::integrations::search::current_registry(state).await;
    let provider = registry.get(provider_id).ok()?;
    let (bytes, mime) = provider.fetch_cover_bytes(cover_id).await.ok()?;
    if bytes.is_empty() || (bytes.len() as u64) > metadata::MAX_COVER_BYTES {
        return None;
    }
    let normalized = mime
        .split(';')
        .next()
        .unwrap_or("image/jpeg")
        .trim()
        .to_string();
    Some((bytes, normalized))
}

/// Serves a media file from a validated directory with CORS headers and chunked range support.
pub fn serve_media_file(
    dir: &Path,
    file_name: &str,
    allowed_extensions: &[&str],
    range_header: Option<&str>,
    head_only: bool,
) -> Response<Vec<u8>> {
    let candidate = dir.join(file_name);
    let Ok(resolved) = crate::commands::paths::ensure_readable(&candidate, allowed_extensions)
    else {
        debug!("auralune-media 404 (not readable): {file_name}");
        return response_404();
    };
    let Ok(mut file) = File::open(&resolved) else {
        debug!("auralune-media bg 404 (open failed): {file_name}");
        return response_404();
    };
    let Ok(meta) = file.metadata() else {
        return response_404();
    };
    let total_len = meta.len();
    let mime = content_type_for_path(&resolved);

    // A whole file is only read into memory for an image of a sane size; everything else (video
    // backgrounds, huge images) is answered in chunks, with or without a `Range` header.
    let whole_image = mime.starts_with("image/") && total_len <= MAX_FULL_IMAGE_BYTES;
    if range_header.is_some() || !whole_image {
        let Some(range) = audio_chunk_range(range_header, total_len) else {
            return response_416(total_len);
        };
        let chunk_len = range.end - range.start + 1;
        let (actual_len, actual_end, body) = if head_only {
            (chunk_len as usize, range.end, Vec::new())
        } else {
            if file.seek(SeekFrom::Start(range.start)).is_err() {
                return response_404();
            }
            let mut buf = Vec::with_capacity(chunk_len as usize);
            if (&mut file).take(chunk_len).read_to_end(&mut buf).is_err() || buf.is_empty() {
                return response_404();
            }
            let actual_end = range.start + (buf.len() as u64) - 1;
            (buf.len(), actual_end, buf)
        };
        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::CACHE_CONTROL, CACHE_CONTROL_IMMUTABLE)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
            .header(
                header::CONTENT_RANGE,
                format!("bytes {}-{actual_end}/{total_len}", range.start),
            )
            .header(header::CONTENT_LENGTH, actual_len.to_string())
            .body(body)
            .unwrap_or_else(|_| response_404());
    }

    let (len, body) = if head_only {
        (total_len as usize, Vec::new())
    } else {
        let mut bytes = Vec::with_capacity(total_len as usize);
        if file.read_to_end(&mut bytes).is_err() {
            return response_404();
        }
        (bytes.len(), bytes)
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, CACHE_CONTROL_IMMUTABLE)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .header(header::CONTENT_LENGTH, len.to_string())
        .body(body)
        .unwrap_or_else(|_| response_404())
}

/// Serves a theme wallpaper, resized to the screen when the stored image is much larger.
/// Videos are fetched with `Range` requests and always come from the original file.
pub fn serve_background(
    dir: &Path,
    file_name: &str,
    range_header: Option<&str>,
    head_only: bool,
    screen: (u32, u32),
) -> Response<Vec<u8>> {
    if range_header.is_none() {
        let variant = wallpaper_variant(&dir.join(file_name), screen);
        let location = variant
            .as_deref()
            .and_then(|path| Some((path.parent()?, path.file_name()?.to_str()?)));
        if let Some((folder, name)) = location {
            return serve_media_file(folder, name, &["jpg", "png"], None, head_only);
        }
    }
    serve_media_file(
        dir,
        file_name,
        BACKGROUND_EXTENSIONS,
        range_header,
        head_only,
    )
}

/// Asynchronous Tauri URI scheme protocol handler registered under `auralune-media`.
pub fn handle_request<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    match *request.method() {
        Method::OPTIONS => {
            responder.respond(response_options());
            return;
        }
        Method::GET | Method::HEAD => {}
        _ => {
            responder.respond(response_405());
            return;
        }
    }
    let head_only = *request.method() == Method::HEAD;

    let uri_str = request.uri().to_string();
    let Some(route) = parse_media_route(&uri_str) else {
        debug!("auralune-media 404 (invalid route): {uri_str}");
        responder.respond(response_404());
        return;
    };

    let text_header = |name: header::HeaderName| {
        let value = request.headers().get(name)?;
        value.to_str().ok().map(str::to_string)
    };
    let range_header = text_header(header::RANGE);
    let if_none_match = text_header(header::IF_NONE_MATCH);
    let app_handle = ctx.app_handle().clone();

    tauri::async_runtime::spawn(async move {
        let Some(state) = app_handle.try_state::<AppState>() else {
            responder.respond(response_404());
            return;
        };

        let response = match route {
            MediaRoute::Background { ref file_name } => {
                let data_dir = APP_DATA_DIR
                    .get()
                    .cloned()
                    .or_else(|| app_handle.path().app_data_dir().ok());
                let file_name = file_name.clone();
                let range_header = range_header.clone();
                match data_dir {
                    Some(dir) => {
                        let ranged = range_header.is_some();
                        let serve = move || {
                            serve_background(
                                &backgrounds_dir(&dir),
                                &file_name,
                                range_header.as_deref(),
                                head_only,
                                screen_size(),
                            )
                        };
                        // A request for the whole file may resize it, so it waits its turn.
                        // Video chunks must not wait for that.
                        let served = if ranged {
                            tokio::task::spawn_blocking(serve).await
                        } else {
                            run_wallpaper_job(serve).await
                        };
                        served.unwrap_or_else(|_| response_404())
                    }
                    None => response_404(),
                }
            }
            MediaRoute::RadioCover { ref file_name } => {
                let data_dir = APP_DATA_DIR
                    .get()
                    .cloned()
                    .or_else(|| app_handle.path().app_data_dir().ok());
                let file_name = file_name.clone();
                let range_header = range_header.clone();
                match data_dir {
                    Some(dir) => tauri::async_runtime::spawn_blocking(move || {
                        serve_media_file(
                            &radio_covers_dir(&dir),
                            &file_name,
                            crate::commands::paths::IMAGE_EXTENSIONS,
                            range_header.as_deref(),
                            head_only,
                        )
                    })
                    .await
                    .unwrap_or_else(|_| response_404()),
                    None => response_404(),
                }
            }
            MediaRoute::PlaylistCover { ref file_name } => {
                let data_dir = APP_DATA_DIR
                    .get()
                    .cloned()
                    .or_else(|| app_handle.path().app_data_dir().ok());
                let file_name = file_name.clone();
                let range_header = range_header.clone();
                match data_dir {
                    Some(dir) => tauri::async_runtime::spawn_blocking(move || {
                        serve_media_file(
                            &playlist_covers_dir(&dir),
                            &file_name,
                            crate::commands::paths::IMAGE_EXTENSIONS,
                            range_header.as_deref(),
                            head_only,
                        )
                    })
                    .await
                    .unwrap_or_else(|_| response_404()),
                    None => response_404(),
                }
            }
            MediaRoute::TrackAudio { track_id } => {
                // The path comes from the library database, never from the URL.
                match state.db.get_track_by_id(track_id).await.ok().flatten() {
                    Some(track) if !track.path.starts_with("http") => {
                        let path = audio_engine::uri::local_path(&track.path);
                        let range_header = range_header.clone();
                        tauri::async_runtime::spawn_blocking(move || {
                            serve_audio_file(
                                &path,
                                range_header.as_deref(),
                                if_none_match.as_deref(),
                                head_only,
                            )
                        })
                        .await
                        .unwrap_or_else(|_| response_404())
                    }
                    _ => {
                        debug!("auralune-media 404 (audio miss): {uri_str}");
                        response_404()
                    }
                }
            }
            MediaRoute::ProviderCover {
                ref provider_id,
                ref cover_id,
            } if !state.providers.cache_enabled.load(Ordering::Relaxed) => {
                match fetch_uncached_provider_cover(state.inner(), provider_id, cover_id).await {
                    Some((bytes, mime)) => response_bytes_with_cache(
                        StatusCode::OK,
                        &mime,
                        "no-store",
                        bytes,
                        head_only,
                    ),
                    None => {
                        debug!("auralune-media 404 (uncached provider cover miss): {uri_str}");
                        response_404()
                    }
                }
            }
            ref cover_route => {
                let read =
                    move |path: &Path| serve_cover_file(path, if_none_match.as_deref(), head_only);
                let served = match cover_route {
                    MediaRoute::AlbumCover { size, .. }
                    | MediaRoute::TrackCover { size, .. }
                    | MediaRoute::CurrentCover { size } => {
                        match cover_sources(state.inner(), cover_route).await {
                            Some(sources) => with_thumbnail(sources, *size, read).await.flatten(),
                            None => None,
                        }
                    }
                    _ => match resolve_cover_thumbnail_path(state.inner(), cover_route, None).await
                    {
                        Some(path) => tokio::task::spawn_blocking(move || read(&path))
                            .await
                            .ok()
                            .flatten(),
                        None => None,
                    },
                };
                served.unwrap_or_else(|| {
                    debug!("auralune-media 404 (cover miss): {uri_str}");
                    response_404()
                })
            }
        };

        responder.respond(response);
    });
}
