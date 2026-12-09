//! Importing audio files and playlists from web URLs via `yt-dlp`.

use super::error::CommandError;
use crate::AppState;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::Duration;
use tauri::State;
use tracing::{error, info};

/// Maximum yt-dlp download time (large playlists); a hung process is killed.
const YTDLP_TIMEOUT: Duration = Duration::from_secs(60 * 60);

/// yt-dlp `--audio-format` for the format the UI asked for. `best` ("Original", the default)
/// copies the downloaded audio stream into an audio file without re-encoding: converting a lossy
/// stream (YouTube's Opus or AAC) to FLAC only makes it bigger, never better.
pub fn url_import_audio_format(requested: Option<&str>) -> &'static str {
    match requested.map(|f| f.trim().to_ascii_lowercase()).as_deref() {
        Some("flac") => "flac",
        Some("mp3") => "mp3",
        Some("opus") => "opus",
        Some("m4a") => "m4a",
        Some("wav") => "wav",
        Some("ogg") => "vorbis",
        _ => "best",
    }
}

/// Format label for an imported file: the chosen target, or with "Original" the file's own type.
fn imported_format_label(audio_fmt: &str, path: &std::path::Path) -> String {
    if audio_fmt != "best" {
        return audio_fmt.to_uppercase();
    }
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_uppercase)
        .unwrap_or_else(|| "ORIGINAL".to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportedItemDto {
    pub file_path: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: Option<i64>,
    pub format: String,
    pub track: Option<storage::TrackRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UrlImportResultDto {
    pub total_downloaded: usize,
    pub items: Vec<ImportedItemDto>,
    pub file_path: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: Option<i64>,
    pub format: String,
    pub track: Option<storage::TrackRecord>,
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn import_audio_from_url(
    url: String,
    target_dir: Option<String>,
    format: Option<String>,
    bitrate: Option<String>,
    download_playlist: Option<bool>,
    max_items: Option<u32>,
    folder_structure: Option<String>,
    state: State<'_, AppState>,
) -> Result<UrlImportResultDto, CommandError> {
    let target_dir = target_dir
        .as_deref()
        .map(|dir| {
            super::paths::ensure_writable(std::path::Path::new(dir))
                .map(|p| p.to_string_lossy().into_owned())
        })
        .transpose()?;
    let clean_url = url.trim().to_string();
    if clean_url.is_empty() {
        return Err(CommandError::validation("The URL must not be empty."));
    }
    if !clean_url.starts_with("http://") && !clean_url.starts_with("https://") {
        return Err(CommandError::validation(
            "Invalid URL protocol (http:// or https:// required).",
        ));
    }

    info!(
        "Tauri command: import_audio_from_url('{}', format={:?}, bitrate={:?}, playlist={:?}, max={:?})",
        clean_url, format, bitrate, download_playlist, max_items
    );

    // 1. Check that an app-managed or system yt-dlp is available
    if !crate::setup::is_ytdlp_available() {
        return Err(CommandError::tool_missing(format!(
            "yt-dlp is not installed. Install it in {} to import audio from URLs (converting formats also needs ffmpeg from your package manager).",
            providers::youtube::TOOLS_SETTINGS_HINT
        )));
    }

    // 2. Determine the target folder
    let dest_dir = if let Some(ref dir) = target_dir {
        let trimmed = dir.trim();
        if trimmed.is_empty() {
            let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
            PathBuf::from(home).join("Music").join("Auralune")
        } else {
            PathBuf::from(trimmed)
        }
    } else {
        let default_music = std::env::var("XDG_MUSIC_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
                PathBuf::from(home).join("Music")
            });
        default_music.join("Auralune")
    };

    tokio::fs::create_dir_all(&dest_dir)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to create the target directory"))?;

    // 3. Format choice
    let audio_fmt = url_import_audio_format(format.as_deref());

    // 4. Quality / bitrate (cleaned up and mapped to the preferred yt-dlp ffmpeg value)
    let clean_bitrate = match bitrate
        .as_deref()
        .unwrap_or("0")
        .trim()
        .to_lowercase()
        .as_str()
    {
        "320" | "320k" | "320kbps" => "320",
        "256" | "256k" | "256kbps" => "256",
        "192" | "192k" | "192kbps" => "192",
        "160" | "160k" | "160kbps" => "160",
        "128" | "128k" | "128kbps" => "128",
        "96" | "96k" | "96kbps" => "96",
        _ => "0",
    };

    // 5. Folder structure and output template
    let structure_mode = folder_structure.as_deref().unwrap_or("flat");
    let template_rel = match structure_mode {
        "artist_album" => "%(artist,uploader,channel|Unknown Artist)s/%(album,playlist_title|Singles)s/%(playlist_index&{:02d} - |)s%(title)s.%(ext)s",
        "playlist" => "%(playlist_title,album,uploader,channel|Downloads)s/%(playlist_index&{:02d} - |)s%(title)s.%(ext)s",
        _ => "%(title)s.%(ext)s",
    };
    // yt-dlp would read `%` in a folder name as a template field, so it is escaped as `%%`.
    let escaped_dir = dest_dir.to_string_lossy().replace('%', "%%");
    let output_template = format!("{escaped_dir}/{template_rel}");

    let is_playlist = download_playlist.unwrap_or(false);
    info!(
        "Starting yt-dlp: fmt={}, bitrate={}, playlist={}, max={:?}, template={}",
        audio_fmt, clean_bitrate, is_playlist, max_items, output_template
    );

    let start_time = std::time::SystemTime::now();

    let mut cmd = crate::setup::ytdlp_tokio_command();
    // Never the user's own yt-dlp config: it could redirect the output outside the chosen folder.
    cmd.arg("--ignore-config");
    if is_playlist {
        cmd.arg("--yes-playlist");
        if let Some(max) = max_items {
            if max > 0 {
                cmd.arg("--max-downloads").arg(max.to_string());
            }
        }
    } else {
        cmd.arg("--no-playlist");
    }

    // Audio-only formats (no video to throw away), never a DRC variant, Opus first; sites that
    // only offer combined files fall back to `best`.
    cmd.arg("-f")
        .arg(format!("{}/best", providers::youtube::YTDLP_AUDIO_FORMAT))
        .arg("-S")
        .arg(providers::youtube::StreamQuality::Best.format_sort())
        .arg("-x")
        .arg("--audio-format")
        .arg(audio_fmt)
        .arg("--audio-quality")
        .arg(clean_bitrate)
        .arg("--embed-thumbnail")
        .arg("--add-metadata")
        .arg("-o")
        .arg(&output_template)
        .arg("--print")
        .arg("after_move:filepath")
        .arg("--")
        .arg(&clean_url)
        .kill_on_drop(true);

    let output = tokio::time::timeout(YTDLP_TIMEOUT, cmd.output())
        .await
        .map_err(|_| {
            CommandError::validation(format!(
                "yt-dlp download time limit exceeded ({} min)",
                YTDLP_TIMEOUT.as_secs() / 60
            ))
        })?
        .map_err(|e| CommandError::from(e).context("Failed to start the yt-dlp process"))?;

    let stdout_str = String::from_utf8_lossy(&output.stdout);
    let stderr_str = String::from_utf8_lossy(&output.stderr);

    // Look for file paths in the output lines (download order)
    let mut resolved_files: Vec<PathBuf> = Vec::new();
    for line in stdout_str.lines() {
        let trimmed = line.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            // The printed path comes from a subprocess: it must be a file inside the target folder.
            if providers::shared::is_file_inside_dir(&dest_dir, &p) && !resolved_files.contains(&p)
            {
                resolved_files.push(p);
            }
        }
    }

    // Exit code 101 in yt-dlp means a deliberate stop after reaching --max-downloads (MaxDownloadsReached)
    let is_successful_exit = output.status.success() || output.status.code() == Some(101);

    // Fallback: if no paths could be read from stdout, search the directory recursively
    if resolved_files.is_empty() {
        let mut dirs_to_visit = vec![dest_dir.clone()];
        let since = start_time
            .checked_sub(Duration::from_secs(5))
            .unwrap_or(start_time);
        let mut discovered = Vec::new();

        while let Some(current_dir) = dirs_to_visit.pop() {
            if let Ok(mut read_dir) = tokio::fs::read_dir(&current_dir).await {
                while let Ok(Some(entry)) = read_dir.next_entry().await {
                    let path = entry.path();
                    // `file_type()` does not follow links, so a link loop cannot hang the search.
                    let Ok(file_type) = entry.file_type().await else {
                        continue;
                    };
                    if file_type.is_dir() {
                        dirs_to_visit.push(path);
                    } else if file_type.is_file()
                        && domain::paths::has_allowed_extension(
                            &path,
                            domain::paths::AUDIO_EXTENSIONS,
                        )
                    {
                        if let Ok(meta) = entry.metadata().await {
                            if let Ok(modified) = meta.modified() {
                                if modified >= since {
                                    discovered.push((path, modified));
                                }
                            }
                        }
                    }
                }
            }
        }

        discovered.sort_by_key(|(_, m)| *m);
        resolved_files = discovered.into_iter().map(|(p, _)| p).collect();
    }

    if !is_successful_exit && resolved_files.is_empty() {
        let err_detail = if !stderr_str.trim().is_empty() {
            stderr_str.trim()
        } else {
            stdout_str.trim()
        };
        error!("yt-dlp failed: {}", err_detail);
        return Err(CommandError::new(
            super::error::ErrorCode::Network,
            format!("Download or conversion failed: {err_detail}"),
        ));
    }

    if resolved_files.is_empty() {
        return Err(CommandError::not_found(
            "Download finished, but no downloaded files were found in the target folder.",
        ));
    }

    info!(
        "Downloaded {} audio files from the URL. Starting library indexing...",
        resolved_files.len()
    );

    // 6. Index the downloaded files in the Auralune database right away
    state
        .scanner
        .scan_paths(&resolved_files, &state.db)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to index the tracks in the library"))?;

    // 7. Build the record list for the returned files
    let resolved_strs: Vec<String> = resolved_files
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    let tracks_by_path = state
        .db
        .get_tracks_with_album_by_paths(&resolved_strs)
        .await
        .unwrap_or_default();

    let mut items = Vec::with_capacity(resolved_files.len());
    for (path, final_path_str) in resolved_files.iter().zip(resolved_strs) {
        let track_and_album = tracks_by_path.get(&final_path_str);
        let track_record = track_and_album.map(|(t, _)| t);

        let title = track_record.map(|t| t.title.clone()).unwrap_or_else(|| {
            path.file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "Downloaded track".to_string())
        });

        let artist = track_record
            .map(|t| t.artist.clone())
            .unwrap_or_else(|| "Unknown Artist".to_string());

        let album = track_and_album.and_then(|(_, a)| a.clone());
        let duration_ms = track_record.map(|t| t.duration_ms);

        items.push(ImportedItemDto {
            file_path: final_path_str,
            title,
            artist,
            album,
            duration_ms,
            format: imported_format_label(audio_fmt, path),
            track: track_record.cloned(),
        });
    }

    let total_downloaded = items.len();
    let first = items.first().cloned();

    Ok(UrlImportResultDto {
        total_downloaded,
        items: items.clone(),
        file_path: first
            .as_ref()
            .map(|i| i.file_path.clone())
            .unwrap_or_default(),
        title: first
            .as_ref()
            .map(|i| i.title.clone())
            .unwrap_or_else(|| "Downloaded tracks".to_string()),
        artist: first
            .as_ref()
            .map(|i| i.artist.clone())
            .unwrap_or_else(|| "Various Artists".to_string()),
        album: first.as_ref().and_then(|i| i.album.clone()),
        duration_ms: first.as_ref().and_then(|i| i.duration_ms),
        format: first
            .as_ref()
            .map(|i| i.format.clone())
            .unwrap_or_else(|| audio_fmt.to_uppercase()),
        track: first.and_then(|i| i.track),
    })
}
