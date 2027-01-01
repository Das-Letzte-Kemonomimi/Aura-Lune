//! What `yt-dlp` prints about a download, and the stream built from it.

use super::cache::CachedProviderSidecar;
use crate::ProviderError;
use crate::model::ResolvedStream;
use std::path::Path;

pub(super) const YTDLP_PRINT_FORMAT: &str = "%(acodec)s\t%(abr)s\t%(asr)s\t%(ext)s\t%(title)s\t%(artist,uploader,channel)s\t%(album)s\t%(duration)s\t%(thumbnail)s\t%(format_id)s";

/// A printed field, unless yt-dlp had nothing to print there.
fn field(raw: &str) -> Option<String> {
    let text = raw.trim();
    (!matches!(text, "" | "NA" | "None")).then(|| text.to_string())
}

fn positive_number(raw: &str) -> Option<f64> {
    raw.trim().parse().ok().filter(|&number| number > 0.0)
}

/// The codec as the app shows it, or else the one a file with the extension usually has.
fn codec_label(codec: Option<&str>, extension: Option<&str>) -> Option<String> {
    let label = codec
        .filter(|codec| !codec.eq_ignore_ascii_case("none"))
        .or(extension)?
        .to_ascii_uppercase();
    Some(match label.as_str() {
        "WEBM" => "OPUS".to_string(),
        mp4a if mp4a.starts_with("MP4A") => "AAC".to_string(),
        _ => label,
    })
}

/// Reads a line in [`YTDLP_PRINT_FORMAT`].
pub(super) fn parse_ytdlp_print_meta(line: &str) -> Option<CachedProviderSidecar> {
    let columns: Vec<&str> = line.split('\t').collect();
    let [
        codec,
        bitrate,
        sample_rate,
        extension,
        title,
        artist,
        album,
        duration,
        cover,
        rest @ ..,
    ] = columns.as_slice()
    else {
        return None;
    };
    Some(CachedProviderSidecar {
        title: field(title),
        artist: field(artist),
        album: field(album),
        duration_ms: positive_number(duration).map(|seconds| (seconds * 1000.0).round() as u64),
        cover_url: field(cover)
            .filter(|url| url.starts_with("https://") || url.starts_with("http://")),
        codec: codec_label(field(codec).as_deref(), field(extension).as_deref()),
        bitrate_kbps: positive_number(bitrate).map(|kbps| kbps.round() as u32),
        sample_rate_hz: positive_number(sample_rate).map(|hz| hz.round() as u32),
        format_id: rest.first().and_then(|id| field(id)),
        ..Default::default()
    })
}

fn mime_type(extension: &str) -> Option<&'static str> {
    Some(match extension.to_ascii_lowercase().as_str() {
        "webm" => "audio/webm",
        "m4a" | "mp4" => "audio/mp4",
        "opus" => "audio/opus",
        "ogg" => "audio/ogg",
        "mp3" => "audio/mpeg",
        _ => return None,
    })
}

pub(super) fn path_to_resolved_stream(
    path: &Path,
    sidecar: CachedProviderSidecar,
) -> Result<ResolvedStream, ProviderError> {
    let url = reqwest::Url::from_file_path(path).map_err(|()| {
        ProviderError::Internal(format!(
            "Could not convert downloaded track path '{}' to file:// URL.",
            path.display()
        ))
    })?;
    let extension = path.extension().and_then(|e| e.to_str());
    Ok(ResolvedStream {
        url: url.to_string(),
        mime_type: extension.and_then(mime_type).map(str::to_string),
        bitrate_kbps: sidecar.bitrate_kbps,
        codec: sidecar.codec.or_else(|| codec_label(None, extension)),
        sample_rate_hz: sidecar.sample_rate_hz,
        local_path: Some(path.to_string_lossy().into_owned()),
        duration_ms: sidecar.duration_ms,
        replaygain_track_gain_db: sidecar.track_gain_db,
        replaygain_track_peak: sidecar.track_peak,
        ..Default::default()
    })
}
