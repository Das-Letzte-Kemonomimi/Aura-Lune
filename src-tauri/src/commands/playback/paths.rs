//! Turns files, addresses and program arguments into something playable.

use super::*;
use crate::commands::error::ErrorCode;
use crate::commands::paths::{ensure_readable, is_web_url, real_path, real_path_or_given};
use std::sync::LazyLock;
use storage::Database;

const SAMPLE_FILE_NAME: &str = "Skrzydła Białe.flac";
static EMBEDDED_SAMPLE: &[u8] = include_bytes!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../tests/fixtures/Skrzydła Białe.flac"
));

pub fn resolve_or_extract_sample_track(data_dir: &Path) -> Option<SampleTrackDto> {
    let extracted = data_dir.join("sample").join(SAMPLE_FILE_NAME);
    let installed = crate::platform::paths::system_sample_track_paths().iter();
    let found = [
        extracted.clone(),
        Path::new("tests/fixtures").join(SAMPLE_FILE_NAME),
    ]
    .into_iter()
    .chain(installed.map(PathBuf::from))
    .find(|path| path.is_file());
    let file = if let Some(file) = found {
        file
    } else {
        std::fs::create_dir_all(extracted.parent()?).ok()?;
        std::fs::write(&extracted, EMBEDDED_SAMPLE).ok()?;
        extracted
    };
    Some(SampleTrackDto {
        path: real_path_or_given(&file).to_string_lossy().into_owned(),
        title: "Skrzydła Białe".to_string(),
        artist: "Das Letzte Kemonomimi".to_string(),
        album: Some("Skrzydła Białe".to_string()),
        duration_ms: 56820,
        genre: Some("Folk-Rock".to_string()),
    })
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
    if is_web_url(raw) || is_provider_uri(raw) {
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
        let file = real_path(&path)?;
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

/// The address in a program argument: a web address, or a file that exists. A relative path is
/// one of `cwd`, the folder that the program was started in, or else of this process.
pub fn normalize_path_or_url(input: &str, cwd: Option<&str>) -> Option<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }
    if is_web_url(trimmed) {
        return Some(trimmed.to_string());
    }
    if trimmed.starts_with("file://") {
        let parsed = url::Url::parse(trimmed)
            .ok()
            .and_then(|url| url.to_file_path().ok());
        let stripped = PathBuf::from(domain::paths::strip_file_uri_str(trimmed).as_ref());
        let existing = parsed.into_iter().chain([stripped]).find(|p| p.exists());
        if let Some(path) = existing {
            return Some(path.to_string_lossy().into_owned());
        }
    }
    let path = Path::new(cwd.unwrap_or_default()).join(trimmed);
    path.is_file()
        .then(|| real_path_or_given(&path).to_string_lossy().into_owned())
}

pub fn is_supported_audio(path: &str) -> bool {
    [
        domain::paths::AUDIO_EXTENSIONS,
        domain::paths::PLAYBACK_DROP_EXTENSIONS,
    ]
    .iter()
    .any(|extensions| domain::paths::has_allowed_extension(Path::new(path), extensions))
}

pub fn extract_audio_paths_from_args(args: &[String], cwd: Option<&str>) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .filter_map(|arg| normalize_path_or_url(arg, cwd))
        .filter(|path| is_web_url(path) || is_supported_audio(path))
        .collect()
}

#[tauri::command]
pub async fn get_default_music_dir() -> Result<String, CommandError> {
    tokio::task::spawn_blocking(default_music_dir).await?
}

fn default_music_dir() -> Result<String, CommandError> {
    use crate::platform::paths;
    let existing = [paths::default_music_dir(), paths::default_downloads_dir()]
        .into_iter()
        .flatten()
        .find(|dir| dir.exists());
    let dir = existing.or_else(paths::home_dir).ok_or_else(|| {
        // Never suggest a shared temp directory: the UI falls back to the folder picker instead.
        CommandError::not_found("No home directory is set; choose a music folder manually")
    })?;
    Ok(dir.to_string_lossy().into_owned())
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
