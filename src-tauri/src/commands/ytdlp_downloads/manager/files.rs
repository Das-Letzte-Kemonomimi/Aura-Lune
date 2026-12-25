//! Partial files, finished files and readable failure messages.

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

fn is_part_filename(name: &str) -> bool {
    name.ends_with(".part") || name.ends_with(".ytdl") || name.contains(".part-Frag")
}

pub(super) async fn cleanup_part_files(dest_dir: &Path, since: SystemTime) {
    let cutoff = since.checked_sub(Duration::from_secs(5)).unwrap_or(since);
    let mut dirs = vec![dest_dir.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        let Ok(mut rd) = tokio::fs::read_dir(&dir).await else {
            continue;
        };
        while let Ok(Some(entry)) = rd.next_entry().await {
            let Ok(ft) = entry.file_type().await else {
                continue;
            };
            let path = entry.path();
            if ft.is_dir() {
                dirs.push(path);
            } else if ft.is_file() {
                let name = entry.file_name();
                if is_part_filename(&name.to_string_lossy()) {
                    let recent = entry
                        .metadata()
                        .await
                        .ok()
                        .and_then(|m| m.modified().ok())
                        .is_some_and(|m| m >= cutoff);
                    if recent {
                        let _ = tokio::fs::remove_file(&path).await;
                    }
                }
            }
        }
    }
}

pub(super) async fn discover_recent_audio(dest_dir: &Path, since: SystemTime) -> Vec<PathBuf> {
    let cutoff = since.checked_sub(Duration::from_secs(5)).unwrap_or(since);
    let mut dirs = vec![dest_dir.to_path_buf()];
    let mut discovered = Vec::new();
    while let Some(dir) = dirs.pop() {
        let Ok(mut rd) = tokio::fs::read_dir(&dir).await else {
            continue;
        };
        while let Ok(Some(entry)) = rd.next_entry().await {
            let Ok(ft) = entry.file_type().await else {
                continue;
            };
            let path = entry.path();
            if ft.is_dir() {
                dirs.push(path);
            } else if ft.is_file()
                && domain::paths::has_allowed_extension(&path, domain::paths::AUDIO_EXTENSIONS)
                && let Ok(meta) = entry.metadata().await
                && let Ok(modified) = meta.modified()
                && modified >= cutoff
            {
                discovered.push((path, modified));
            }
        }
    }
    discovered.sort_by_key(|(_, m)| *m);
    discovered.into_iter().map(|(p, _)| p).collect()
}
