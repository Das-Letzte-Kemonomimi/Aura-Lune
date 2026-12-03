//! Custom `auralune-media` URI scheme protocol for serving covers and theme wallpapers.
//!
//! URLs carry only database IDs or SHA-256 content hashes (never filesystem paths):
//! - `auralune-media://localhost/cover/album/{album_id}?s={256|768}&v={ver}`
//! - `auralune-media://localhost/cover/track/{track_id}?s={256|768}&v={ver}`
//! - `auralune-media://localhost/cover/current?s={256|768}&v={ver}`
//! - `auralune-media://localhost/bg/{sha256}.{ext}`
//! - `auralune-media://localhost/radio-cover/{sha256}.{ext}`
//! - `auralune-media://localhost/audio/track/{track_id}` (the Recap soundtrack; Range requests, read-only)

use crate::commands::paths::{media_mime_for_ext, AUDIO_EXTENSIONS, BACKGROUND_EXTENSIONS};
use crate::media_cache::{fnv64, thumbnail_file, thumbnail_for_audio};
use crate::AppState;
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{OnceLock, RwLock};
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};
use tracing::debug;

pub const MEDIA_SCHEME: &str = "auralune-media";
pub const MEDIA_HOST: &str = "localhost";
pub const DEFAULT_COVER_SIZE: u32 = 256;
pub const LARGE_COVER_SIZE: u32 = 768;

const CACHE_CONTROL_IMMUTABLE: &str = "public, max-age=31536000, immutable";
/// Audio can change on disk (tag edits, replaced files), so it is never cached as immutable.
const CACHE_CONTROL_AUDIO: &str = "no-cache";
/// Largest slice of an audio file served per request; the WebView asks for the rest with `Range`.
pub const AUDIO_CHUNK_BYTES: u64 = 2 * 1024 * 1024;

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
    match current_album_generation(album_id) {
        Some(gen) => {
            format!("{MEDIA_SCHEME}://{MEDIA_HOST}/cover/album/{album_id}?s={DEFAULT_COVER_SIZE}&v={hash:016x}-{gen}")
        }
        None => {
            format!("{MEDIA_SCHEME}://{MEDIA_HOST}/cover/album/{album_id}?s={DEFAULT_COVER_SIZE}&v={hash:016x}")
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
        "{MEDIA_SCHEME}://{MEDIA_HOST}/cover/track/{track_id}?s={DEFAULT_COVER_SIZE}&v={version}"
    )
}

/// Builds a media URL for the audio engine's currently loaded non-library track artwork.
pub fn current_cover_url(version: &str) -> String {
    format!("{MEDIA_SCHEME}://{MEDIA_HOST}/cover/current?s={DEFAULT_COVER_SIZE}&v={version}")
}

/// Builds a media URL for a content-addressed background file in `app_data/backgrounds/`.
pub fn background_url(file_name: &str) -> String {
    format!("{MEDIA_SCHEME}://{MEDIA_HOST}/bg/{file_name}")
}

/// Builds a media URL for a content-addressed custom radio station cover in `app_data/radio-covers/`.
pub fn radio_cover_url(file_name: &str) -> String {
    format!("{MEDIA_SCHEME}://{MEDIA_HOST}/radio-cover/{file_name}")
}

/// Parsed route targets accepted by the `auralune-media` protocol.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MediaRoute {
    AlbumCover { album_id: i64, size: u32 },
    TrackCover { track_id: i64, size: u32 },
    CurrentCover { size: u32 },
    Background { file_name: String },
    RadioCover { file_name: String },
    TrackAudio { track_id: i64 },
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

/// Pure route parser for `auralune-media://localhost/...` or `/path?query` URIs.
pub fn parse_media_route(raw: &str) -> Option<MediaRoute> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\\') || trimmed.contains("..") {
        return None;
    }

    let path_and_query = if let Some(rest) = trimmed.strip_prefix(&format!("{MEDIA_SCHEME}://")) {
        let (_, path_part) = rest.split_once('/')?;
        path_part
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
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn response_416(total_len: u64) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::RANGE_NOT_SATISFIABLE)
        .header(header::CONTENT_RANGE, format!("bytes */{total_len}"))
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
fn serve_audio_file(path: &Path, range_header: Option<&str>) -> Response<Vec<u8>> {
    let Ok(resolved) = crate::commands::paths::ensure_readable(path, AUDIO_EXTENSIONS) else {
        return response_404();
    };
    let Ok(mut file) = File::open(&resolved) else {
        return response_404();
    };
    let Ok(meta) = file.metadata() else {
        return response_404();
    };
    let total_len = meta.len();
    let Some(range) = audio_chunk_range(range_header, total_len) else {
        return response_416(total_len);
    };
    if file.seek(SeekFrom::Start(range.start)).is_err() {
        return response_404();
    }
    let chunk_len = range.end - range.start + 1;
    let mut buf = Vec::with_capacity(chunk_len as usize);
    if (&mut file).take(chunk_len).read_to_end(&mut buf).is_err() {
        return response_404();
    }
    Response::builder()
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::CONTENT_TYPE, audio_mime_for_path(&resolved))
        .header(header::CACHE_CONTROL, CACHE_CONTROL_AUDIO)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .header(
            header::CONTENT_RANGE,
            format!("bytes {}-{}/{total_len}", range.start, range.end),
        )
        .header(header::CONTENT_LENGTH, buf.len().to_string())
        .body(buf)
        .unwrap_or_else(|_| response_404())
}

fn response_bytes(status: StatusCode, content_type: &str, bytes: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CACHE_CONTROL, CACHE_CONTROL_IMMUTABLE)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .header(header::CONTENT_LENGTH, bytes.len().to_string())
        .body(bytes)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

/// Resolves a cover [`MediaRoute`] to its cached thumbnail file path at `size` (`256` or `768`).
pub async fn resolve_cover_thumbnail_path(
    state: &AppState,
    route: &MediaRoute,
    size_override: Option<u32>,
) -> Option<PathBuf> {
    match route {
        MediaRoute::AlbumCover { album_id, size } => {
            let target_size = size_override.unwrap_or(*size);
            let album = state.db.get_album_by_id(*album_id).await.ok().flatten()?;
            let cover_str = album.cover_path.filter(|s| !s.trim().is_empty())?;
            if cover_str.starts_with("http://") || cover_str.starts_with("https://") {
                return None;
            }
            let src = audio_engine::uri::local_path(&cover_str);
            tauri::async_runtime::spawn_blocking(move || thumbnail_file(&src, target_size))
                .await
                .ok()
                .flatten()
        }
        MediaRoute::TrackCover { track_id, size } => {
            let target_size = size_override.unwrap_or(*size);
            let track = state.db.get_track_by_id(*track_id).await.ok().flatten()?;
            let album_cover = match track.album_id {
                Some(alb_id) => state
                    .db
                    .get_album_by_id(alb_id)
                    .await
                    .ok()
                    .flatten()
                    .and_then(|alb| alb.cover_path)
                    .filter(|s| {
                        !s.trim().is_empty()
                            && !s.starts_with("http://")
                            && !s.starts_with("https://")
                    }),
                None => None,
            };
            let track_path = audio_engine::uri::local_path(&track.path);
            tauri::async_runtime::spawn_blocking(move || {
                if let Some(cp) = album_cover {
                    let cover_path = audio_engine::uri::local_path(&cp);
                    if let Some(thumb) = thumbnail_file(&cover_path, target_size) {
                        return Some(thumb);
                    }
                }
                thumbnail_for_audio(&track_path, target_size)
            })
            .await
            .ok()
            .flatten()
        }
        MediaRoute::CurrentCover { size } => {
            let target_size = size_override.unwrap_or(*size);
            let engine_path = engine_local_track_path(&state.engine)?;
            tauri::async_runtime::spawn_blocking(move || {
                thumbnail_for_audio(&engine_path, target_size)
            })
            .await
            .ok()
            .flatten()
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
    }
}

fn serve_media_file(
    dir: &Path,
    file_name: &str,
    allowed_extensions: &[&str],
    range_header: Option<&str>,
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

    if let Some(rh) = range_header {
        let Some(range) = parse_range(rh, total_len) else {
            return response_416(total_len);
        };
        let chunk_len = (range.end - range.start + 1) as usize;
        if file.seek(SeekFrom::Start(range.start)).is_err() {
            return response_404();
        }
        let mut buf = Vec::with_capacity(chunk_len);
        if (&mut file)
            .take(chunk_len as u64)
            .read_to_end(&mut buf)
            .is_err()
        {
            return response_404();
        }
        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::CACHE_CONTROL, CACHE_CONTROL_IMMUTABLE)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(
                header::CONTENT_RANGE,
                format!("bytes {}-{}/{total_len}", range.start, range.end),
            )
            .header(header::CONTENT_LENGTH, buf.len().to_string())
            .body(buf)
            .unwrap_or_else(|_| response_404());
    }

    let mut bytes = Vec::with_capacity(total_len.min(16 * 1024 * 1024) as usize);
    if file.read_to_end(&mut bytes).is_err() {
        return response_404();
    }
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, CACHE_CONTROL_IMMUTABLE)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, bytes.len().to_string())
        .body(bytes)
        .unwrap_or_else(|_| response_404())
}

/// Asynchronous Tauri URI scheme protocol handler registered under `auralune-media`.
pub fn handle_request<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let uri_str = request.uri().to_string();
    let Some(route) = parse_media_route(&uri_str) else {
        debug!("auralune-media 404 (invalid route): {uri_str}");
        responder.respond(response_404());
        return;
    };

    let range_header = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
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
                    Some(dir) => tauri::async_runtime::spawn_blocking(move || {
                        serve_media_file(
                            &backgrounds_dir(&dir),
                            &file_name,
                            BACKGROUND_EXTENSIONS,
                            range_header.as_deref(),
                        )
                    })
                    .await
                    .unwrap_or_else(|_| response_404()),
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
                            serve_audio_file(&path, range_header.as_deref())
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
            ref cover_route => {
                let thumb_path =
                    resolve_cover_thumbnail_path(state.inner(), cover_route, None).await;
                match thumb_path {
                    Some(p) => tauri::async_runtime::spawn_blocking(move || {
                        let mime = content_type_for_path(&p);
                        std::fs::read(&p)
                            .ok()
                            .map(|bytes| response_bytes(StatusCode::OK, mime, bytes))
                    })
                    .await
                    .ok()
                    .flatten()
                    .unwrap_or_else(|| {
                        debug!("auralune-media 404 (cover read failed): {uri_str}");
                        response_404()
                    }),
                    None => {
                        debug!("auralune-media 404 (cover miss): {uri_str}");
                        response_404()
                    }
                }
            }
        };

        responder.respond(response);
    });
}
