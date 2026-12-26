//! Turns files, addresses and program arguments into something playable.

use super::*;
use crate::commands::error::ErrorCode;
use crate::commands::paths::ensure_readable;
use std::sync::LazyLock;
use storage::Database;

pub fn resolve_or_extract_sample_track(data_dir: &Path) -> Option<SampleTrackDto> {
    let mut candidates = vec![
        data_dir.join("sample").join("Skrzydła Białe.flac"),
        PathBuf::from("tests/fixtures/Skrzydła Białe.flac"),
    ];
    for sys_path in crate::platform::paths::system_sample_track_paths() {
        candidates.push(PathBuf::from(sys_path));
    }

    for candidate in &candidates {
        if candidate.exists() && candidate.is_file() {
            let path_str = domain::paths::strip_verbatim_prefix(
                candidate
                    .canonicalize()
                    .unwrap_or_else(|_| candidate.clone()),
            )
            .to_string_lossy()
            .to_string();
            return Some(SampleTrackDto {
                path: path_str,
                title: "Skrzydła Białe".to_string(),
                artist: "Das Letzte Kemonomimi".to_string(),
                album: Some("Skrzydła Białe".to_string()),
                duration_ms: 56820,
                genre: Some("Folk-Rock".to_string()),
            });
        }
    }

    static EMBEDDED_SAMPLE: &[u8] = include_bytes!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../tests/fixtures/Skrzydła Białe.flac"
    ));
    let target_path = data_dir.join("sample").join("Skrzydła Białe.flac");
    if let Some(parent) = target_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if std::fs::write(&target_path, EMBEDDED_SAMPLE).is_ok() {
        let path_str = domain::paths::strip_verbatim_prefix(
            target_path
                .canonicalize()
                .unwrap_or_else(|_| target_path.clone()),
        )
        .to_string_lossy()
        .to_string();
        Some(SampleTrackDto {
            path: path_str,
            title: "Skrzydła Białe".to_string(),
            artist: "Das Letzte Kemonomimi".to_string(),
            album: Some("Skrzydła Białe".to_string()),
            duration_ms: 56820,
            genre: Some("Folk-Rock".to_string()),
        })
    } else {
        None
    }
}

/// Endings of the files that may be played: those the library reads, and containers GStreamer
/// plays although their tags are not read. Playlists are not among them.
pub static PLAYABLE_EXTENSIONS: LazyLock<Vec<&'static str>> = LazyLock::new(|| {
    [
        domain::paths::AUDIO_EXTENSIONS,
        &[
            "wave", "wma", "webm", "weba", "mka", "mkv", "mp4", "oga", "mp2", "mpc", "tta",
        ],
    ]
    .concat()
});

/// Where to load what the user asked to play from. Network and provider addresses come back
/// unchanged. A path or `file://` address must lead to an audio file, which comes back with its
/// links resolved. Blocking.
pub fn playable_source(raw: &str) -> Result<String, CommandError> {
    let is_remote = ["http://", "https://", "auralune-provider://"]
        .iter()
        .any(|scheme| raw.starts_with(scheme));
    if is_remote {
        return Ok(raw.to_string());
    }
    let file = ensure_readable(&audio_engine::uri::local_path(raw), &PLAYABLE_EXTENSIONS)?;
    file_address(&file)
}

/// [`playable_source`], which also accepts a library track with any other ending. The library
/// stores where a link leads, and `song.flac` may lead to a file without an ending, so both the
/// address as given and the file behind it are looked up.
pub async fn playable_or_library_source(db: &Database, raw: &str) -> Result<String, CommandError> {
    let requested = raw.to_string();
    let refusal = match tokio::task::spawn_blocking(move || playable_source(&requested)).await? {
        Err(e) if e.code == ErrorCode::Validation => e,
        source_or_error => return source_or_error,
    };
    let path = audio_engine::uri::local_path(raw);
    let resolved = tokio::task::spawn_blocking(move || {
        let file = domain::paths::strip_verbatim_prefix(path.canonicalize()?);
        Ok::<_, std::io::Error>(file.is_file().then_some(file))
    })
    .await??;
    let Some(file) = resolved else {
        return Err(refusal);
    };
    let in_library = db.find_track_by_path_or_uri(raw).await?.is_some()
        || db
            .find_track_by_path_or_uri(&file.to_string_lossy())
            .await?
            .is_some();
    if !in_library {
        return Err(refusal);
    }
    file_address(&file)
}

/// The path as text, or as a `file://` address when its name is not valid UTF-8.
fn file_address(file: &Path) -> Result<String, CommandError> {
    if let Some(path) = file.to_str() {
        return Ok(path.to_string());
    }
    url::Url::from_file_path(file)
        .map(String::from)
        .map_err(|()| {
            CommandError::validation(format!("This file cannot be played: {}", file.display()))
        })
}

pub fn normalize_path_or_url(input: &str, cwd: Option<&str>) -> Option<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }

    if trimmed.starts_with("file://") {
        if let Ok(parsed) = url::Url::parse(trimmed)
            && let Ok(path) = parsed.to_file_path()
            && path.exists()
        {
            return Some(path.to_string_lossy().to_string());
        }
        let stripped = domain::paths::strip_file_uri_str(trimmed);
        let p = Path::new(stripped.as_ref());
        if p.exists() {
            return Some(p.to_string_lossy().to_string());
        }
    } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Some(trimmed.to_string());
    }

    let p = Path::new(trimmed);
    if p.is_file() {
        if let Ok(canonical) = p.canonicalize() {
            return Some(
                domain::paths::strip_verbatim_prefix(canonical)
                    .to_string_lossy()
                    .to_string(),
            );
        }
        return Some(trimmed.to_string());
    }

    if let Some(c) = cwd {
        let joined = Path::new(c).join(trimmed);
        if joined.is_file() {
            if let Ok(canonical) = joined.canonicalize() {
                return Some(
                    domain::paths::strip_verbatim_prefix(canonical)
                        .to_string_lossy()
                        .to_string(),
                );
            }
            return Some(joined.to_string_lossy().to_string());
        }
    }

    None
}

pub fn is_supported_audio(path: &str) -> bool {
    let p = Path::new(path);
    domain::paths::has_allowed_extension(p, domain::paths::AUDIO_EXTENSIONS)
        || domain::paths::has_allowed_extension(p, domain::paths::PLAYBACK_DROP_EXTENSIONS)
}

pub fn extract_audio_paths_from_args(args: &[String], cwd: Option<&str>) -> Vec<String> {
    let mut results = Vec::new();
    for arg in args.iter().skip(1) {
        if arg.starts_with('-') {
            continue;
        }
        if let Some(valid_path) = normalize_path_or_url(arg, cwd)
            && (is_supported_audio(&valid_path)
                || valid_path.starts_with("http://")
                || valid_path.starts_with("https://"))
        {
            results.push(valid_path);
        }
    }
    results
}

#[tauri::command]
pub async fn get_default_music_dir() -> Result<String, CommandError> {
    tokio::task::spawn_blocking(default_music_dir).await?
}

fn default_music_dir() -> Result<String, CommandError> {
    if let Some(music) = crate::platform::paths::default_music_dir().filter(|p| p.exists()) {
        return Ok(music.to_string_lossy().to_string());
    }
    if let Some(downloads) = crate::platform::paths::default_downloads_dir().filter(|p| p.exists())
    {
        return Ok(downloads.to_string_lossy().to_string());
    }
    if let Some(home) = crate::platform::paths::home_dir() {
        return Ok(home.to_string_lossy().to_string());
    }
    // Never suggest a shared temp directory: the UI falls back to the folder picker instead.
    Err(CommandError::not_found(
        "No home directory is set; choose a music folder manually",
    ))
}

#[tauri::command]
pub async fn get_sample_track(
    app: tauri::AppHandle,
) -> Result<Option<SampleTrackDto>, CommandError> {
    let data_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    Ok(tokio::task::spawn_blocking(move || resolve_or_extract_sample_track(&data_dir)).await?)
}
