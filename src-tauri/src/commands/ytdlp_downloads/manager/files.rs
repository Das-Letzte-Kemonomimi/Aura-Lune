//! Readable failure messages.

use super::*;

pub(super) fn format_failure_message(stderr_detail: &str, audio_fmt: &str, url: &str) -> String {
    let lower = stderr_detail.to_ascii_lowercase();
    // yt-dlp's words for a missing tool: a damaged file makes it mention ffprobe too.
    let tool_missing = [
        "ffmpeg not found",
        "ffprobe not found",
        "ffmpeg is not installed",
    ]
    .iter()
    .any(|wording| lower.contains(wording));
    if needs_ffmpeg(audio_fmt, url) && tool_missing {
        // YouTube audio needs ffmpeg whatever the format, so "Original" is no way out there.
        if is_youtube_url(url) {
            return format!(
                "Saving the audio failed because ffmpeg is missing or unusable. Install ffmpeg from your package manager. ({stderr_detail})"
            );
        }
        return format!(
            "Audio conversion to {} failed because ffmpeg is missing or unusable. Install ffmpeg from your package manager, or choose Original (no conversion). ({stderr_detail})",
            audio_fmt.to_uppercase()
        );
    }
    if stderr_detail.is_empty() {
        "yt-dlp download failed.".to_string()
    } else {
        format!("Download failed: {stderr_detail}")
    }
}
