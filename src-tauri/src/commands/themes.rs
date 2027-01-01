//! Themes, and the pictures and videos the listener picks for them, for playlists and for stations.

use super::error::CommandError;
use super::paths::{
    BACKGROUND_EXTENSIONS, IMAGE_EXTENSIONS, ensure_readable, ext_for_media_mime,
    normalize_media_ext,
};
use crate::AppState;
use crate::fs_util::{StagedFile, write_atomic};
use crate::media_protocol;
use domain::{DEFAULT_THEME_ID, Theme};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::Path;
use storage::Database;
use tauri::{Manager, State};

const MAX_IMAGE_BG_BYTES: usize = 25 * 1024 * 1024;
pub(crate) const MAX_VIDEO_BG_BYTES: usize = 100 * 1024 * 1024;

pub(super) fn max_bg_bytes_for_ext(ext: &str) -> usize {
    match ext {
        "mp4" | "webm" => MAX_VIDEO_BG_BYTES,
        _ => MAX_IMAGE_BG_BYTES,
    }
}

/// Streams a local file into `dest_dir/{sha256}.{ext}` and returns that name.
fn store_hashed_media_file(
    dest_dir: &Path,
    src_path: &Path,
    allowed_extensions: &[&str],
    unsupported_message: &str,
) -> Result<String, CommandError> {
    let resolved = ensure_readable(src_path, allowed_extensions)?;
    let extension = resolved.extension().and_then(|s| s.to_str());
    let Some(extension) = extension.and_then(normalize_media_ext) else {
        return Err(CommandError::validation(unsupported_message));
    };
    let max_size = max_bg_bytes_for_ext(extension);
    std::fs::create_dir_all(dest_dir)
        .map_err(|e| CommandError::from(e).context("Failed to create media storage directory"))?;

    // The final name is the hash, known only after the copy.
    let staged = StagedFile::beside(&dest_dir.join("media"));
    let mut reader = std::fs::File::open(&resolved)
        .map_err(|e| CommandError::from(e).context("Failed to open the media file"))?;
    let mut writer = std::fs::File::create(staged.path())
        .map_err(|e| CommandError::from(e).context("Failed to stage the media file"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total = 0;
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| CommandError::from(e).context("Failed to read the media file"))?;
        if n == 0 {
            break;
        }
        total += n;
        if total > max_size {
            return Err(CommandError::validation(format!(
                "The file is too large (max. {} MB)",
                max_size / (1024 * 1024)
            )));
        }
        hasher.update(&buf[..n]);
        writer
            .write_all(&buf[..n])
            .map_err(|e| CommandError::from(e).context("Failed to write the media file"))?;
    }
    drop(writer);

    let file_name = format!("{}.{extension}", hex::encode(hasher.finalize()));
    let dest_path = dest_dir.join(&file_name);
    if !dest_path.exists() {
        staged
            .persist(&dest_path)
            .map_err(|e| CommandError::from(e).context("Failed to finalise media file"))?;
    }
    Ok(file_name)
}

/// Streams a local file into `app_data/backgrounds/{sha256}.{ext}` and returns its media URL.
pub fn store_background_file(data_dir: &Path, src_path: &Path) -> Result<String, CommandError> {
    let file_name = store_hashed_media_file(
        &media_protocol::backgrounds_dir(data_dir),
        src_path,
        BACKGROUND_EXTENSIONS,
        "Supported files are PNG, JPG, WebP, GIF and animated MP4/WebM video backgrounds",
    )?;
    Ok(media_protocol::background_url(&file_name))
}

/// Streams a local image file into `app_data/radio-covers/{sha256}.{ext}` and returns its media URL.
pub fn store_radio_cover_file(data_dir: &Path, src_path: &Path) -> Result<String, CommandError> {
    let file_name = store_hashed_media_file(
        &media_protocol::radio_covers_dir(data_dir),
        src_path,
        IMAGE_EXTENSIONS,
        "Supported radio cover formats are PNG, JPG, WebP, and GIF",
    )?;
    Ok(media_protocol::radio_cover_url(&file_name))
}

/// Streams a local image file into `app_data/playlist-covers/{sha256}.{ext}` and returns
/// `(stored_file_name, media_url)`.
pub fn store_playlist_cover_file(
    data_dir: &Path,
    src_path: &Path,
) -> Result<(String, String), CommandError> {
    let file_name = store_hashed_media_file(
        &media_protocol::playlist_covers_dir(data_dir),
        src_path,
        IMAGE_EXTENSIONS,
        "Supported playlist cover formats are PNG, JPG, WebP, and GIF",
    )?;
    let url = media_protocol::playlist_cover_url(&file_name);
    Ok((file_name, url))
}

/// Writes decoded background bytes into `app_data/backgrounds/{sha256}.{ext}` and returns its media URL.
pub fn store_background_bytes(
    data_dir: &Path,
    bytes: &[u8],
    ext: &str,
) -> Result<String, CommandError> {
    let Some(clean_ext) = normalize_media_ext(ext) else {
        return Err(CommandError::validation(
            "Unsupported background media format",
        ));
    };
    let max_size = max_bg_bytes_for_ext(clean_ext);
    if bytes.len() > max_size {
        return Err(CommandError::validation(format!(
            "The background file is too large (max. {} MB)",
            max_size / (1024 * 1024)
        )));
    }
    let file_name = format!("{}.{clean_ext}", hex::encode(Sha256::digest(bytes)));
    let dest_path = media_protocol::backgrounds_dir(data_dir).join(&file_name);
    if !dest_path.exists() {
        write_atomic(&dest_path, bytes)
            .map_err(|e| CommandError::from(e).context("Failed to write background file"))?;
    }
    Ok(media_protocol::background_url(&file_name))
}

/// Converts a `data:<mime>;base64,...` wallpaper ref into a stored `auralune-media://localhost/bg/...` URL.
pub fn normalize_background_ref_for_storage(
    data_dir: &Path,
    bg_ref: Option<String>,
) -> Result<Option<String>, CommandError> {
    let Some(reference) = bg_ref.as_deref().map(str::trim).filter(|r| !r.is_empty()) else {
        return Ok(None);
    };
    let Some(data) = reference.strip_prefix("data:") else {
        return Ok(Some(reference.to_string()));
    };
    let Some((header, _)) = data.split_once(',') else {
        return Err(CommandError::validation("Invalid data URI background"));
    };
    let mime = header.split(';').next().unwrap_or_default();
    let Some(ext) = ext_for_media_mime(mime) else {
        return Err(CommandError::validation(format!(
            "Unsupported background data URI MIME type: {mime}"
        )));
    };
    let max_bytes = max_bg_bytes_for_ext(ext);
    let bytes = super::uploads::decode_upload(reference, max_bytes, "background file")?;
    store_background_bytes(data_dir, &bytes, ext).map(Some)
}

#[derive(Debug, Clone, Serialize)]
pub struct ListedThemeDto {
    #[serde(flatten)]
    pub theme: Theme,
    /// Ships with the app: it can be restored, but not deleted.
    pub builtin: bool,
}

impl From<Theme> for ListedThemeDto {
    fn from(theme: Theme) -> Self {
        Self {
            builtin: domain::builtin_theme(&theme.id).is_some(),
            theme,
        }
    }
}

#[tauri::command]
pub async fn list_themes(state: State<'_, AppState>) -> Result<Vec<ListedThemeDto>, CommandError> {
    let themes = state.db.list_themes().await?;
    Ok(themes.into_iter().map(ListedThemeDto::from).collect())
}

/// Deletes a theme of the listener's own. Its wallpaper stays: other themes may use it.
#[tauri::command]
pub async fn delete_theme(
    theme_id: String,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    if domain::builtin_theme(&theme_id).is_some() {
        return Err(CommandError::validation(
            "Built-in themes cannot be deleted",
        ));
    }
    if !state.db.delete_theme(&theme_id).await? {
        return Err(CommandError::not_found(format!(
            "Theme '{theme_id}' does not exist"
        )));
    }
    Ok(())
}

/// Gives a built-in theme its original colours and background back.
#[tauri::command]
pub async fn restore_builtin_theme(
    theme_id: String,
    state: State<'_, AppState>,
) -> Result<Theme, CommandError> {
    let theme = domain::builtin_theme(&theme_id).ok_or_else(|| {
        CommandError::not_found(format!("There is no built-in theme '{theme_id}'"))
    })?;
    state.db.save_theme(&theme).await?;
    Ok(theme)
}

#[tauri::command]
pub async fn get_active_theme(state: State<'_, AppState>) -> Result<Theme, CommandError> {
    let active_id = state.db.get_app_setting("active_theme_id").await?;
    if let Some(id) = active_id
        && let Some(theme) = state.db.get_theme(&id).await?
    {
        return Ok(theme);
    }
    require_theme(&state.db, DEFAULT_THEME_ID).await
}

pub(super) async fn require_theme(db: &Database, theme_id: &str) -> Result<Theme, CommandError> {
    let theme = db.get_theme(theme_id).await?;
    theme.ok_or_else(|| CommandError::not_found(format!("Theme '{theme_id}' does not exist")))
}

#[tauri::command]
pub async fn set_active_theme(
    theme_id: String,
    state: State<'_, AppState>,
) -> Result<Theme, CommandError> {
    let theme = require_theme(&state.db, &theme_id).await?;
    state
        .db
        .set_app_setting("active_theme_id", &theme_id)
        .await?;
    Ok(theme)
}

#[tauri::command]
pub async fn update_theme_background(
    theme_id: String,
    background_ref: Option<String>,
    overlay_opacity: f32,
    blur_radius: f32,
    state: State<'_, AppState>,
) -> Result<Theme, CommandError> {
    let mut theme = require_theme(&state.db, &theme_id).await?;
    theme.background_ref = state
        .try_blocking(move |state| {
            normalize_background_ref_for_storage(&state.providers.data_dir, background_ref)
        })
        .await?;
    theme.overlay_opacity = overlay_opacity;
    theme.blur_radius = blur_radius;
    theme.validate()?;
    state.db.save_theme(&theme).await?;
    Ok(theme)
}

#[tauri::command]
pub async fn upload_background_image(
    file_path: String,
    app: tauri::AppHandle,
) -> Result<String, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    tokio::task::spawn_blocking(move || store_background_file(&data_dir, Path::new(&file_path)))
        .await?
}
