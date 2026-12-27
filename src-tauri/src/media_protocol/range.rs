//! Serving files, whole or by byte range.

use super::response::{
    ALLOW_ANY_ORIGIN, CACHE_CONTROL_AUDIO, CACHE_CONTROL_IMMUTABLE, cache_file_etag, etag_matches,
    file_etag, response_304, response_404, response_416,
};
use crate::commands::paths::{
    AUDIO_EXTENSIONS, BACKGROUND_EXTENSIONS, ensure_readable, media_mime_for_ext,
};
use crate::commands::themes::MAX_VIDEO_BG_BYTES;
use crate::media_cache::wallpaper_variant;
use crate::platform::TargetOs;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use tauri::http::{Response, StatusCode, header};
use tracing::debug;

/// Largest slice of a file served per request when the answer is chunked.
pub const AUDIO_CHUNK_BYTES: u64 = 2 * 1024 * 1024;

/// Largest image answered whole (`200`) to a request without `Range`. A wallpaper or cover has to
/// arrive complete, so this is generous; anything bigger goes out in chunks.
pub const MAX_FULL_IMAGE_BYTES: u64 = 64 * 1024 * 1024;

/// Largest video sent without chunks (see [`video_answer_limit`]): the largest one the app stores.
pub const MAX_FULL_VIDEO_BYTES: u64 = MAX_VIDEO_BG_BYTES as u64;

/// Largest song sent without chunks (see [`audio_answer_limit`]). Covers lossless albums up to
/// long high-resolution tracks, and bounds what one request can hold in memory.
pub const MAX_FULL_AUDIO_BYTES: u64 = 128 * 1024 * 1024;

/// The most bytes of a video of `total_len` bytes to put in one answer.
pub fn video_answer_limit(os: TargetOs, total_len: u64) -> u64 {
    answer_limit(os, total_len, MAX_FULL_VIDEO_BYTES)
}

/// The most bytes of a song of `total_len` bytes to put in one answer. A larger song is chunked
/// on every platform, and then WebKitGTK can only play its first chunk.
pub fn audio_answer_limit(os: TargetOs, total_len: u64) -> u64 {
    answer_limit(os, total_len, MAX_FULL_AUDIO_BYTES)
}

/// WebKitGTK ignores the total in `Content-Range`: it takes the length of the answer plus the
/// offset it asked for as the size of the file, and never asks for more. A chunk would hide an
/// index at the end of an mp4, stop any longer video early, and end a song as soon as it is
/// sought past the chunk. WebView2 reads the total and asks for the next chunk, so there a file
/// never has to be in memory at once.
fn answer_limit(os: TargetOs, total_len: u64, max_full: u64) -> u64 {
    match os {
        TargetOs::Linux if total_len <= max_full => total_len,
        TargetOs::Linux | TargetOs::Windows => AUDIO_CHUNK_BYTES,
    }
}

/// Inclusive HTTP byte range `[start, end]`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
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

/// The byte range of a chunked answer: the asked range (or the whole file when none
/// was asked), capped at [`AUDIO_CHUNK_BYTES`]. `None` when the asked range cannot be satisfied.
pub fn audio_chunk_range(range_header: Option<&str>, total_len: u64) -> Option<ByteRange> {
    capped_range(range_header, total_len, AUDIO_CHUNK_BYTES)
}

fn capped_range(range_header: Option<&str>, total_len: u64, max_len: u64) -> Option<ByteRange> {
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
    let end = asked.end.min(asked.start + max_len - 1);
    Some(ByteRange {
        start: asked.start,
        end,
    })
}

pub(super) fn content_type_for_path(path: &Path) -> &'static str {
    let ext = path.extension().and_then(|e| e.to_str());
    match ext {
        // Only covers of the providers come in these.
        Some("svg") => "image/svg+xml",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        _ => ext.and_then(media_mime_for_ext).unwrap_or("image/jpeg"),
    }
}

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

/// Answers `206 Partial Content` with one slice of a file, at most `max_len` bytes long.
fn serve_slice(
    mut file: File,
    total_len: u64,
    range_header: Option<&str>,
    max_len: u64,
    head_only: bool,
    headers: &[(header::HeaderName, &str)],
) -> Response<Vec<u8>> {
    let Some(range) = capped_range(range_header, total_len, max_len) else {
        return response_416(total_len);
    };
    let asked_len = range.end - range.start + 1;
    let mut body = Vec::new();
    let mut len = asked_len;
    if !head_only {
        if file.seek(SeekFrom::Start(range.start)).is_err() {
            return response_404();
        }
        body.reserve_exact(asked_len as usize);
        if file.take(asked_len).read_to_end(&mut body).is_err() || body.is_empty() {
            return response_404();
        }
        len = body.len() as u64;
    }
    let last = range.start + len - 1;
    let mut response = Response::builder()
        .status(StatusCode::PARTIAL_CONTENT)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .header(
            header::CONTENT_RANGE,
            format!("bytes {}-{last}/{total_len}", range.start),
        )
        .header(header::CONTENT_LENGTH, len);
    for (name, value) in headers {
        response = response.header(name, *value);
    }
    response.body(body).unwrap_or_else(|_| response_404())
}

/// Serves a library audio file (already resolved from the database by track id) from the asked
/// offset, as far as [`audio_answer_limit`] allows.
pub fn serve_audio_file(
    path: &Path,
    range_header: Option<&str>,
    if_none_match: Option<&str>,
    head_only: bool,
) -> Response<Vec<u8>> {
    let Ok(resolved) = ensure_readable(path, AUDIO_EXTENSIONS) else {
        return response_404();
    };
    let Ok(file) = File::open(&resolved) else {
        return response_404();
    };
    let Ok(meta) = file.metadata() else {
        return response_404();
    };
    let etag = file_etag(&meta);
    if etag_matches(if_none_match, &etag) {
        return response_304(&etag, CACHE_CONTROL_AUDIO);
    }
    let headers = [
        (header::CONTENT_TYPE, audio_mime_for_path(&resolved)),
        (header::CACHE_CONTROL, CACHE_CONTROL_AUDIO),
        (header::ETAG, etag.as_str()),
    ];
    serve_slice(
        file,
        meta.len(),
        range_header,
        audio_answer_limit(TargetOs::CURRENT, meta.len()),
        head_only,
        &headers,
    )
}

/// Serves a media file from a validated directory with CORS headers and chunked range support.
/// Its name is a hash of the content, so a copy with the same name and size is still good.
pub fn serve_media_file(
    dir: &Path,
    file_name: &str,
    allowed_extensions: &[&str],
    range_header: Option<&str>,
    if_none_match: Option<&str>,
    head_only: bool,
) -> Response<Vec<u8>> {
    let candidate = dir.join(file_name);
    let Ok(resolved) = ensure_readable(&candidate, allowed_extensions) else {
        debug!("auralune-media 404 (not readable): {file_name}");
        return response_404();
    };
    let Ok(mut file) = File::open(&resolved) else {
        debug!("auralune-media 404 (open failed): {file_name}");
        return response_404();
    };
    let Ok(meta) = file.metadata() else {
        return response_404();
    };
    let total_len = meta.len();
    let etag = cache_file_etag(&resolved, total_len);
    if etag_matches(if_none_match, &etag) {
        return response_304(&etag, CACHE_CONTROL_IMMUTABLE);
    }
    let mime = content_type_for_path(&resolved);

    // Without a `Range` header a file of a sane size is answered whole; anything bigger goes out
    // in chunks, so that it is never read into memory at once.
    let (whole_limit, slice_limit) = if mime.starts_with("video/") {
        let limit = video_answer_limit(TargetOs::CURRENT, total_len);
        (limit, limit)
    } else {
        (MAX_FULL_IMAGE_BYTES, AUDIO_CHUNK_BYTES)
    };
    if range_header.is_some() || total_len > whole_limit {
        let headers = [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, CACHE_CONTROL_IMMUTABLE),
            (header::ETAG, etag.as_str()),
        ];
        return serve_slice(
            file,
            total_len,
            range_header,
            slice_limit,
            head_only,
            &headers,
        );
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
        .header(header::ETAG, etag)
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
    if_none_match: Option<&str>,
    head_only: bool,
    screen: (u32, u32),
) -> Response<Vec<u8>> {
    if range_header.is_none() {
        let variant = wallpaper_variant(&dir.join(file_name), screen);
        let location = variant
            .as_deref()
            .and_then(|path| Some((path.parent()?, path.file_name()?.to_str()?)));
        if let Some((folder, name)) = location {
            return serve_media_file(
                folder,
                name,
                &["jpg", "png"],
                None,
                if_none_match,
                head_only,
            );
        }
    }
    serve_media_file(
        dir,
        file_name,
        BACKGROUND_EXTENSIONS,
        range_header,
        if_none_match,
        head_only,
    )
}
