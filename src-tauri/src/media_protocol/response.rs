//! Responses without a file behind them, and cache validation.

use crate::media_cache::fnv64;
use std::path::Path;
use tauri::http::{Response, StatusCode, header};

pub(super) const CACHE_CONTROL_IMMUTABLE: &str = "public, max-age=31536000, immutable";

/// Audio can change on disk (tag edits, replaced files), so it is never cached as immutable.
pub(super) const CACHE_CONTROL_AUDIO: &str = "no-cache";

/// Covers of a self-hosted server: another server may have a different one at the same address.
pub(super) const CACHE_CONTROL_SERVER_COVER: &str = "no-cache";

/// Covers and the Recap soundtrack are loaded with `crossOrigin="anonymous"` so the Recap can draw
/// them on a canvas (share card) and feed them to an `AnalyserNode` without tainting either. The
/// scheme is only reachable from inside the app's own WebView, so a wildcard exposes nothing.
pub(super) const ALLOW_ANY_ORIGIN: &str = "*";

pub(super) fn response_404() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

/// The caller's copy, named by `etag`, is still the current one.
pub(super) fn response_304(etag: &str, cache_control: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::NOT_MODIFIED)
        .header(header::ETAG, etag)
        .header(header::CACHE_CONTROL, cache_control)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub(super) fn response_405() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::METHOD_NOT_ALLOWED)
        .header(header::ALLOW, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .body(Vec::new())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub(super) fn response_416(total_len: u64) -> Response<Vec<u8>> {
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

pub(super) fn response_bytes_with_cache(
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
pub(super) fn file_etag(meta: &std::fs::Metadata) -> String {
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |since| since.as_millis());
    format!("\"{:x}-{modified_ms:x}\"", meta.len())
}

/// Version of a file in one of the app's caches. Its name is a fingerprint of the source; its
/// modification time only records the last use.
pub(super) fn cache_file_etag(path: &Path, len: u64) -> String {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    format!("\"{len:x}-{:x}\"", fnv64(&name))
}
