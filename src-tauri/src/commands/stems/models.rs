//! AI model downloads/catalog and 4-stem separation & mixer controls.

use super::super::error::CommandError;
use super::super::paths;
use crate::AppState;
use audio_engine::lyrics_dictionary::LYRICS_DICTIONARY_ID;
use audio_engine::stem_separator::{stem_limit_ms, stem_start_position};
use audio_engine::sync::LockExt;
use audio_engine::{
    AudioEngine, StemSeparator, list_available_model_packs, list_available_models,
    remove_model_file,
};
use domain::{
    AiModelFile, AiModelInfo, ModelPackInfo, PlaybackState, QueueItem, StemMixerState,
    StemSeparationData,
};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

const MODEL_DOWNLOAD_PROGRESS_EVENT: &str = "auralune://model-download-progress";
const PROGRESS_INTERVAL: Duration = Duration::from_millis(200);

#[derive(Clone, Serialize)]
struct StemProgressPayload {
    track_id: i64,
    progress: f32,
    message: String,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
enum ModelDownloadStatus {
    Downloading,
    Completed,
}

#[derive(Clone, Serialize)]
struct ModelDownloadProgressPayload {
    model_id: String,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
    progress: f32,
    status: ModelDownloadStatus,
}

/// Returns a list of installed and available AI models.
#[tauri::command]
pub async fn list_ai_models() -> Result<Vec<AiModelInfo>, CommandError> {
    Ok(tokio::task::spawn_blocking(list_available_models).await?)
}

/// Deletes a downloaded AI model file from disk.
#[tauri::command]
pub async fn delete_ai_model(model_id: String) -> Result<(), CommandError> {
    tokio::task::spawn_blocking(move || Ok(remove_model_file(&model_id).map(|_| ())?)).await?
}

/// Downloads a model's file next to its final place and moves it there once its checksum matches.
async fn download_companion(file: &AiModelFile) -> Result<(), CommandError> {
    let destination = PathBuf::from(&file.file_path);
    let unchecked = destination.with_extension("unchecked");
    downloads::HttpDownloadProvider::new()
        .download(
            &file.download_url,
            &unchecked,
            None,
            Default::default(),
            None,
        )
        .await?;
    let sha1 = file.git_blob_sha1.clone();
    tokio::task::spawn_blocking(move || {
        audio_engine::install_checked_file(&unchecked, &destination, &sha1)
    })
    .await??;
    Ok(())
}

/// Unpacks a downloaded, checked archive into the model's folder and removes the archive.
async fn unpack_dictionary(archive: PathBuf, folder: PathBuf) -> Result<(), CommandError> {
    tokio::task::spawn_blocking(move || {
        let installed = lyrics_text::install_dictionary(&archive, &folder);
        let _ = std::fs::remove_file(&archive);
        Ok(installed?)
    })
    .await?
}

/// Shows how far the download of a model is.
fn download_progress(
    app: AppHandle,
    model_id: String,
) -> Box<dyn Fn(u64, Option<u64>) + Send + Sync> {
    let last_emit = Mutex::new(None::<Instant>);
    Box::new(move |downloaded, total| {
        let finished = total.is_some_and(|total| downloaded >= total);
        {
            let mut last_emit = last_emit.lock_safe();
            if !finished && last_emit.is_some_and(|at| at.elapsed() < PROGRESS_INTERVAL) {
                return;
            }
            *last_emit = Some(Instant::now());
        }
        let total_bytes = total;
        // 1.0 means installed, which only the checksum can tell.
        let progress = total.filter(|&total| total > 0).map_or(0.0, |total| {
            (downloaded as f32 / total as f32).clamp(0.0, 0.99)
        });
        let _ = app.emit(
            MODEL_DOWNLOAD_PROGRESS_EVENT,
            ModelDownloadProgressPayload {
                model_id: model_id.clone(),
                downloaded_bytes: downloaded,
                total_bytes,
                progress,
                status: ModelDownloadStatus::Downloading,
            },
        );
    })
}

/// Downloads an AI model, verifying the checksum of every file.
#[tauri::command]
pub async fn download_ai_model(
    model_id: String,
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let catalog = audio_engine::get_default_model_catalog();
    let model = catalog
        .into_iter()
        .find(|m| m.id == model_id)
        .ok_or_else(|| CommandError::not_found(format!("Unknown AI model: {model_id}")))?;

    let url = model
        .download_url
        .ok_or_else(|| CommandError::validation("Model has no download URL defined"))?;

    let model_path = PathBuf::from(&model.file_path);
    let is_dictionary = model.id == LYRICS_DICTIONARY_ID;
    let dest_path = if is_dictionary {
        model_path.with_extension("zip")
    } else {
        model_path.clone()
    };
    if let Some(parent) = dest_path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }

    // The small files first, so the progress bar follows the model itself.
    for file in &model.companions {
        download_companion(file)
            .await
            .map_err(|e| e.context(format!("Failed to download model {model_id}")))?;
    }

    let progress = download_progress(app_handle.clone(), model_id.clone());
    downloads::HttpDownloadProvider::new()
        .download(
            &url,
            &dest_path,
            Some(&model.sha256),
            Default::default(),
            Some(progress),
        )
        .await
        .map_err(|e| {
            CommandError::from(e).context(format!("Failed to download model {model_id}"))
        })?;

    if is_dictionary {
        unpack_dictionary(dest_path, model_path).await?;
    }
    state.sound_analysis.wake();

    let _ = app_handle.emit(
        MODEL_DOWNLOAD_PROGRESS_EVENT,
        ModelDownloadProgressPayload {
            model_id,
            downloaded_bytes: 0,
            total_bytes: None,
            progress: 1.0,
            status: ModelDownloadStatus::Completed,
        },
    );

    Ok(())
}

/// Returns a list of separation engines for stem projects.
#[tauri::command]
pub async fn list_model_packs() -> Result<Vec<ModelPackInfo>, CommandError> {
    Ok(tokio::task::spawn_blocking(list_available_model_packs).await?)
}

/// Starts 4-stem separation (vocals, drums, bass, other) with the built-in engine.
#[tauri::command]
pub async fn start_stem_separation(
    path: String,
    track_id: i64,
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> Result<StemSeparationData, CommandError> {
    let separation = state
        .try_blocking(move |_| {
            let resolved = paths::ensure_readable(Path::new(&path), paths::AUDIO_EXTENSIONS)?;
            let progress = move |progress, message: &str| {
                let payload = StemProgressPayload {
                    track_id,
                    progress,
                    message: message.to_string(),
                };
                let _ = app_handle.emit("auralune://stem-progress", payload);
            };
            StemSeparator::separate_track(&resolved, track_id, Some(Box::new(progress)))
                .map_err(|e| CommandError::from(e).context("Stem separation error"))
        })
        .await?;
    state
        .db
        .save_stem_tracks(&separation)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to save separated stem tracks"))?;
    Ok(separation)
}

/// Retrieves cached stem separation tracks for a track ID.
#[tauri::command]
pub async fn get_track_stems(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<Option<StemSeparationData>, CommandError> {
    Ok(state.db.get_stem_tracks(track_id).await?)
}

/// Returns where the stems of a track stop (ms), or null when they cover all of it. Answers before
/// a separation too; `project_id` names the stem project whose files are meant.
#[tauri::command]
pub async fn get_stem_limit(
    track_id: i64,
    project_id: Option<i64>,
    state: State<'_, AppState>,
) -> Result<Option<u64>, CommandError> {
    let track = state.db.get_track_by_id(track_id).await?;
    let duration_ms = track.map_or(0, |track| track.duration_ms);
    let stem_file = match project_id {
        _ if duration_ms > 0 => None,
        Some(id) => state
            .db
            .get_stem_project(id)
            .await?
            .and_then(|project| project.channels.into_iter().next())
            .map(|channel| channel.file_path),
        None => state
            .db
            .get_stem_tracks(track_id)
            .await?
            .map(|stems| stems.other_path),
    };
    Ok(tokio::task::spawn_blocking(move || {
        stem_limit_ms(duration_ms, stem_file.as_deref().map(Path::new))
    })
    .await?)
}

/// The song that stems stand for, so that it can come back after them. Blocking: asks the engine.
pub(super) fn original_uri(engine: &AudioEngine, library_path: Option<String>) -> Option<String> {
    library_path
        .or_else(|| engine.current_uri())
        .or_else(|| engine.current_item().map(|item| item.uri))
}

/// Shows `item` as the song that plays.
pub(super) async fn show_item(state: &AppState, item: QueueItem) -> Result<(), CommandError> {
    state
        .run_blocking(move |state| {
            state.engine.set_active_item(item.clone());
            crate::commands::playback::sync_mpris_from_queue_item(&item, state);
        })
        .await
}

/// Loads multi-track stem audio into the real-time audio pipeline, in place of the song as it plays
/// now.
#[tauri::command]
pub async fn load_track_stems(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<StemMixerState, CommandError> {
    let stems = state.db.get_stem_tracks(track_id).await?.ok_or_else(|| {
        CommandError::not_found("No separated stems for this track. Start the separation first.")
    })?;
    let track = state.db.get_track_by_id(track_id).await.ok().flatten();
    let library_path = track.as_ref().map(|track| track.path.clone());
    let mixer_state = state
        .try_blocking(move |state| {
            let engine = &state.engine;
            let mixer_state = StemMixerState {
                enabled: true,
                ..engine.get_stem_mixer_state()
            };
            engine.load_stems(
                &stems,
                mixer_state.clone(),
                original_uri(engine, library_path),
                engine.position().map(stem_start_position),
                engine.state() == PlaybackState::Playing,
            )?;
            Ok::<_, CommandError>(mixer_state)
        })
        .await?;

    if let Some(track) = track {
        let item = QueueItem {
            id: format!("stems-track-{track_id}"),
            ..state.db.queue_item_for_track(&track).await
        };
        show_item(&state, item).await?;
    }
    Ok(mixer_state)
}

/// Updates 4-stem channel mixer volumes and solo/mute flags.
#[tauri::command]
pub async fn set_stem_mixer_state(
    state_payload: StemMixerState,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .try_in_order(move |state| state.engine.set_stem_mixer_state(state_payload))
        .await
}

/// Returns current stem mixer volume levels and channel routing.
#[tauri::command]
pub async fn get_stem_mixer_state(
    state: State<'_, AppState>,
) -> Result<StemMixerState, CommandError> {
    // In turn: a mixer opened right after a change must show it.
    state
        .run_in_order(|state| state.engine.get_stem_mixer_state())
        .await
}
