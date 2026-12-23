//! Native file dialogs, file manager reveal, and external URL opening.

use super::error::CommandError;
pub use crate::platform::dialogs::{DialogOutcome, dialog_outcome};
use tracing::info;

#[tauri::command]
pub async fn pick_folder() -> Result<Option<String>, CommandError> {
    tokio::task::spawn_blocking(crate::platform::dialogs::pick_folder).await?
}

#[tauri::command]
pub async fn pick_files() -> Result<Vec<String>, CommandError> {
    tokio::task::spawn_blocking(crate::platform::dialogs::pick_files).await?
}

#[tauri::command]
pub async fn pick_image_file() -> Result<Option<String>, CommandError> {
    tokio::task::spawn_blocking(crate::platform::dialogs::pick_image_file).await?
}

#[tauri::command]
pub async fn pick_single_audio_file() -> Result<Option<String>, CommandError> {
    tokio::task::spawn_blocking(crate::platform::dialogs::pick_single_audio_file).await?
}

#[tauri::command]
pub async fn pick_save_destination(
    default_name: String,
    extension: String,
) -> Result<Option<String>, CommandError> {
    tokio::task::spawn_blocking(move || {
        crate::platform::dialogs::pick_save_destination(&default_name, &extension)
    })
    .await?
}

#[tauri::command]
pub async fn pick_custom_file(
    title: String,
    filter: String,
) -> Result<Option<String>, CommandError> {
    // The filter is a positional kdialog argument: a value starting with `-` would be an option.
    if filter.trim_start().starts_with('-') {
        return Err(CommandError::validation(format!(
            "Invalid file filter: {filter}"
        )));
    }
    tokio::task::spawn_blocking(move || crate::platform::dialogs::pick_custom_file(&title, &filter))
        .await?
}

#[tauri::command]
pub async fn open_containing_folder(file_path: String) -> Result<String, CommandError> {
    info!("Tauri command: open_containing_folder('{file_path}')");
    tokio::task::spawn_blocking(move || {
        crate::platform::dialogs::open_containing_folder(&file_path)
    })
    .await?
}

#[tauri::command]
pub async fn open_external_url(url: String) -> Result<(), CommandError> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err(CommandError::validation(
            "Only safe URLs (http/https) are allowed",
        ));
    }
    tokio::task::spawn_blocking(move || crate::platform::dialogs::open_external_url(&url)).await?
}
