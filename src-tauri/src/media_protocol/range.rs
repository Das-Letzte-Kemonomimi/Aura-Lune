//! Serving files, whole or by byte range.

use super::response::{
    CACHE_CONTROL_AUDIO, CACHE_CONTROL_IMMUTABLE, cache_file_etag, etag_matches, file_etag, finish,
    response_304, response_404, response_416, with_status,
};
use crate::commands::paths::{
    AUDIO_EXTENSIONS, BACKGROUND_EXTENSIONS, ensure_readable, media_mime_for_ext,
};
use crate::commands::themes::MAX_VIDEO_BG_BYTES;
use crate::media_cache::wallpaper_variant;
use crate::platform::TargetOs;
use std::fs::{File, Metadata};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use tauri::http::{Response, StatusCode, header};
use tracing::debug;

/// Largest slice of a file served per request when the answer is chunked.
pub const AUDIO_CHUNK_BYTES: u64 = 2 * 1024 * 1024;

/// Largest image answered whole (`200`) to a request without `Range`. A wallpaper or cover has to
/// arrive complete, so this is generous; anything bigger goes out in chunks.
pub const MAX_FULL_IMAGE_BYTES: u64 = 64 * 1024 * 1024;

/// Largest video sent without chunks (see [`answer_limit`]): the largest one the app stores.
pub const MAX_FULL_VIDEO_BYTES: u64 = MAX_VIDEO_BG_BYTES as u64;

/// Largest song sent without chunks (see [`answer_limit`]). Covers lossless albums up to long
/// high-resolution tracks, and bounds what one request can hold in memory. A larger one is chunked
/// on every platform, and then WebKitGTK can only play its first chunk.
pub const MAX_FULL_AUDIO_BYTES: u64 = 128 * 1024 * 1024;

/// WebKitGTK ignores the total in `Content-Range`: it takes the length of the answer plus the
/// offset it asked for as the size of the file, and never asks for more. A chunk would hide an
/// index at the end of an mp4, stop any longer video early, and end a song as soon as it is
/// sought past the chunk. WebView2 reads the total and asks for the next chunk, so there a file
/// never has to be in memory at once.
pub fn answer_limit(os: TargetOs, total_len: u64, max_full: u64) -> u64 {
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
    let last = total_len.checked_sub(1)?;
    let (start, end) = header_val.trim().strip_prefix("bytes=")?.split_once('-')?;
    let range = match (start.trim(), end.trim()) {
        ("", suffix) => {
            let length: u64 = suffix.parse().ok()?;
            ByteRange {
                start: total_len.saturating_sub(length),
                end: last,
            }
        }
        (start, "") => ByteRange {
            start: start.parse().ok()?,
            end: last,
        },
        (start, end) => ByteRange {
            start: start.parse().ok()?,
            end: end.parse::<u64>().ok()?.min(last),
        },
    };
    (range.start <= range.end).then_some(range)
}

/// The asked range (or the whole file when none was asked), at most `max_len` bytes long. `None`
/// when the asked range cannot be satisfied.
pub fn capped_range(range_header: Option<&str>, total_len: u64, max_len: u64) -> Option<ByteRange> {
    let asked = parse_range(range_header.unwrap_or("bytes=0-"), total_len)?;
    Some(ByteRange {
        start: asked.start,
        end: asked.end.min(asked.start + max_len - 1),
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
        .map_or_default(str::to_ascii_lowercase);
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

/// What a request asks for beyond its address.
#[derive(Debug, Default)]
pub struct MediaRequest {
    pub range: Option<String>,
    pub if_none_match: Option<String>,
    /// A `HEAD` request: the same headers, and no body.
    pub head_only: bool,
}

/// How a file is described, and how much of it one answer may hold.
pub(super) struct FileAnswer {
    pub(super) mime: &'static str,
    pub(super) cache_control: &'static str,
    pub(super) etag: String,
    /// The largest file that a request without `Range` gets whole (`200`).
    pub(super) whole_limit: u64,
    /// The largest slice of any other answer (`206`).
    pub(super) slice_limit: u64,
}

/// Answers with `file`, or the part of it that was asked for.
pub(super) fn serve_file(
    mut file: File,
    total_len: u64,
    answer: &FileAnswer,
    request: &MediaRequest,
) -> Response<Vec<u8>> {
    let range_header = request.range.as_deref();
    if etag_matches(request.if_none_match.as_deref(), &answer.etag) {
        return response_304(&answer.etag, answer.cache_control);
    }
    let whole = range_header.is_none() && total_len <= answer.whole_limit;
    let (start, mut len) = if whole {
        (0, total_len)
    } else {
        let Some(range) = capped_range(range_header, total_len, answer.slice_limit) else {
            return response_416(total_len);
        };
        (range.start, range.end - range.start + 1)
    };

    let mut body = Vec::new();
    if !request.head_only {
        body.reserve_exact(len as usize);
        let read = file
            .seek(SeekFrom::Start(start))
            .and_then(|_| file.take(len).read_to_end(&mut body));
        // The file may have become shorter since it was measured.
        if read.is_err() || (body.is_empty() && !whole) {
            return response_404();
        }
        len = body.len() as u64;
    }
    let mut response = with_status(if whole {
        StatusCode::OK
    } else {
        StatusCode::PARTIAL_CONTENT
    })
    .header(header::CONTENT_TYPE, answer.mime)
    .header(header::CACHE_CONTROL, answer.cache_control)
    .header(header::ETAG, &answer.etag)
    .header(header::ACCEPT_RANGES, "bytes")
    .header(header::CONTENT_LENGTH, len);
    if !whole {
        let last = start + len - 1;
        response = response.header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{last}/{total_len}"),
        );
    }
    finish(response, body)
}

fn open_readable(path: &Path, allowed_extensions: &[&str]) -> Option<(PathBuf, File, Metadata)> {
    let path = ensure_readable(path, allowed_extensions).ok()?;
    let file = File::open(&path).ok()?;
    let meta = file.metadata().ok()?;
    Some((path, file, meta))
}

/// Serves a library audio file (already resolved from the database by track id) from the asked
/// offset, as far as [`answer_limit`] allows.
pub fn serve_audio_file(path: &Path, request: &MediaRequest) -> Response<Vec<u8>> {
    let Some((path, file, meta)) = open_readable(path, AUDIO_EXTENSIONS) else {
        return response_404();
    };
    let answer = FileAnswer {
        mime: audio_mime_for_path(&path),
        cache_control: CACHE_CONTROL_AUDIO,
        etag: file_etag(&meta),
        whole_limit: 0,
        slice_limit: answer_limit(TargetOs::CURRENT, meta.len(), MAX_FULL_AUDIO_BYTES),
    };
    serve_file(file, meta.len(), &answer, request)
}

/// Serves an image or video from one of the app's folders. Its name is a hash of the content, so a
/// copy with the same name and size is still good.
pub fn serve_media_file(
    path: &Path,
    allowed_extensions: &[&str],
    request: &MediaRequest,
) -> Response<Vec<u8>> {
    let Some((path, file, meta)) = open_readable(path, allowed_extensions) else {
        debug!("auralune-media 404 (not readable): {}", path.display());
        return response_404();
    };
    let mime = content_type_for_path(&path);
    // Without a `Range` header a file of a sane size is answered whole; anything bigger goes out
    // in chunks, so that it is never read into memory at once.
    let (whole_limit, slice_limit) = if mime.starts_with("video/") {
        let limit = answer_limit(TargetOs::CURRENT, meta.len(), MAX_FULL_VIDEO_BYTES);
        (limit, limit)
    } else {
        (MAX_FULL_IMAGE_BYTES, AUDIO_CHUNK_BYTES)
    };
    let answer = FileAnswer {
        mime,
        cache_control: CACHE_CONTROL_IMMUTABLE,
        etag: cache_file_etag(&path, meta.len()),
        whole_limit,
        slice_limit,
    };
    serve_file(file, meta.len(), &answer, request)
}

/// Serves a theme wallpaper, resized to the screen when the stored image is much larger.
/// Videos are fetched with `Range` requests and always come from the original file.
pub fn serve_background(
    path: &Path,
    request: &MediaRequest,
    screen: (u32, u32),
) -> Response<Vec<u8>> {
    let resized = match request.range {
        Some(_) => None,
        None => wallpaper_variant(path, screen),
    };
    match resized {
        Some(variant) => serve_media_file(&variant, &["jpg", "png"], request),
        None => serve_media_file(path, BACKGROUND_EXTENSIONS, request),
    }
}
