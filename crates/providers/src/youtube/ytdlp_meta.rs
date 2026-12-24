//! What `yt-dlp` prints about a download, and the stream built from it.

use super::cache::CachedYouTubeSidecar;
use crate::ProviderError;
use crate::model::ResolvedStream;
use std::path::Path;

pub(super) const YTDLP_PRINT_FORMAT: &str = "%(acodec)s\t%(abr)s\t%(asr)s\t%(ext)s\t%(title)s\t%(artist,uploader,channel)s\t%(album)s\t%(duration)s\t%(thumbnail)s\t%(format_id)s";

pub(super) fn normalize_codec_label(acodec: Option<&str>, ext: Option<&str>) -> Option<String> {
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

pub(super) fn clean_print_field(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() || trimmed == "NA" || trimmed == "None" {
        None
    } else {
        Some(trimmed.to_string())
    }
}

pub(super) fn parse_ytdlp_print_meta(line: &str) -> Option<CachedYouTubeSidecar> {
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

pub(super) fn extension_to_mime(ext: Option<&str>) -> Option<String> {
    match ext.unwrap_or("").trim().to_ascii_lowercase().as_str() {
        "webm" => Some("audio/webm".to_string()),
        "m4a" | "mp4" => Some("audio/mp4".to_string()),
        "opus" => Some("audio/opus".to_string()),
        "ogg" => Some("audio/ogg".to_string()),
        "mp3" => Some("audio/mpeg".to_string()),
        _ => None,
    }
}

pub(super) fn path_to_resolved_stream(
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
