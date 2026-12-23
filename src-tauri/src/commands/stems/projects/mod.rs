//! Multi-track stem studio projects, mix presets, playback and ZIP export.

mod create;
mod export;
mod playback;

use super::super::error::CommandError;
use crate::AppState;
use crate::fs_util::StagedFile;
use audio_engine::{StemSeparator, get_stem_projects_cache_dir};
use domain::{
    PlaybackState, QueueItem, StemChannel, StemProject, StemProjectMix, StemProjectStatus,
};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::{Emitter, State};

pub use create::*;
pub use export::*;
pub use playback::*;

/// Retrieves all saved stem projects.
#[tauri::command]
pub async fn list_stem_projects(
    state: State<'_, AppState>,
) -> Result<Vec<StemProject>, CommandError> {
    state
        .db
        .list_stem_projects()
        .await
        .map_err(CommandError::from)
}

/// Retrieves a single stem project by ID.
#[tauri::command]
pub async fn get_stem_project(
    project_id: i64,
    state: State<'_, AppState>,
) -> Result<Option<StemProject>, CommandError> {
    state
        .db
        .get_stem_project(project_id)
        .await
        .map_err(CommandError::from)
}

/// Deletes a stem project and cleans up cached audio files on disk.
#[tauri::command]
pub async fn delete_stem_project(
    project_id: i64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state.db.delete_stem_project(project_id).await?;

    let cache_dir = get_stem_projects_cache_dir().join(project_id.to_string());
    // A project that never finished may have no folder.
    let _ = tokio::fs::remove_dir_all(&cache_dir).await;
    Ok(())
}

/// Renames a stem project title.
#[tauri::command]
pub async fn rename_stem_project(
    project_id: i64,
    title: String,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .db
        .rename_stem_project(project_id, &title)
        .await
        .map_err(CommandError::from)
}

/// Saves a custom mixer preset snapshot for a stem project.
#[tauri::command]
pub async fn save_stem_project_mix(
    mix: StemProjectMix,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    state
        .db
        .save_stem_project_mix(&mix)
        .await
        .map_err(CommandError::from)
}

/// Retrieves all mixer presets saved for a stem project.
#[tauri::command]
pub async fn get_stem_project_mixes(
    project_id: i64,
    state: State<'_, AppState>,
) -> Result<Vec<StemProjectMix>, CommandError> {
    state
        .db
        .get_stem_project_mixes(project_id)
        .await
        .map_err(CommandError::from)
}
