//! AI model downloads/catalog and 4-stem separation & mixer controls.

use super::super::error::CommandError;
use crate::AppState;
use audio_engine::lyrics_dictionary::LYRICS_DICTIONARY_ID;
use audio_engine::stem_separator::{stem_limit_ms, stem_start_position};
use audio_engine::{
    AudioEngine, StemSeparator, list_available_model_packs, list_available_models,
    remove_model_file,
};
use domain::{
    AiModelFile, AiModelInfo, ModelPackInfo, PlaybackState, QueueItem, StemMixerState,
    StemSeparationData,
};
use downloads::DownloadProvider;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{Emitter, State};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StemProgressPayload {
    pub track_id: i64,
    pub progress: f32,
    pub message: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct ModelDownloadProgressPayload {
    pub model_id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub progress: f32,
    pub status: String,
}

/// Returns a list of installed and available AI models.
#[tauri::command]
pub async fn list_ai_models() -> Result<Vec<AiModelInfo>, CommandError> {
    Ok(tokio::task::spawn_blocking(list_available_models).await?)
}

/// Deletes a downloaded AI model file from disk.
#[tauri::command]
pub async fn delete_ai_model(model_id: String) -> Result<(), CommandError> {
    tokio::task::spawn_blocking(move || {
        remove_model_file(&model_id)
            .map(|_| ())
            .map_err(CommandError::from)
    })
    .await?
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

/// Downloads an AI model, verifying the checksum of every file.
#[tauri::command]
pub async fn download_ai_model(
    model_id: String,
    app_handle: tauri::AppHandle,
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

    let app_handle_clone = app_handle.clone();
    let m_id_clone = model_id.clone();
    let cancel_flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let started = std::time::Instant::now();
    let last_emit = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0));
    const PROGRESS_EMIT_INTERVAL_MS: u64 = 200;

    let provider = downloads::HttpDownloadProvider::new();
    let _ = provider
        .download(
            &url,
            &dest_path,
            Some(&model.sha256),
            cancel_flag,
            Some(Box::new(move |downloaded, total| {
                let elapsed = started.elapsed().as_millis() as u64;
                let finished = total.is_some_and(|t| downloaded >= t);
                let previous = last_emit.load(std::sync::atomic::Ordering::Relaxed);
                if !finished && elapsed.saturating_sub(previous) < PROGRESS_EMIT_INTERVAL_MS {
                    return;
                }
                last_emit.store(elapsed, std::sync::atomic::Ordering::Relaxed);
                let progress = if let Some(tot) = total {
                    if tot > 0 {
                        // 1.0 means installed, which only the checksum can tell.
                        (downloaded as f32 / tot as f32).clamp(0.0, 0.99)
                    } else {
                        0.0
                    }
                } else {
                    0.0
                };
                let _ = app_handle_clone.emit(
                    "auralune://model-download-progress",
                    ModelDownloadProgressPayload {
                        model_id: m_id_clone.clone(),
                        downloaded_bytes: downloaded,
                        total_bytes: total,
                        progress,
                        status: "downloading".to_string(),
                    },
                );
            })),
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
        "auralune://model-download-progress",
        ModelDownloadProgressPayload {
            model_id,
            downloaded_bytes: 0,
            total_bytes: None,
            progress: 1.0,
            status: "completed".to_string(),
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
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<StemSeparationData, CommandError> {
    let path_clone = path.clone();
    let app_handle_clone = app_handle.clone();

    let separation = tokio::task::spawn_blocking(move || {
        let resolved = crate::commands::paths::ensure_readable(
            std::path::Path::new(&path_clone),
            crate::commands::paths::AUDIO_EXTENSIONS,
        )?;
        StemSeparator::separate_track(
            &resolved,
            track_id,
            Some(Box::new(move |progress, message| {
                let _ = app_handle_clone.emit(
                    "auralune://stem-progress",
                    StemProgressPayload {
                        track_id,
                        progress,
                        message: message.to_string(),
                    },
                );
            })),
        )
        .map_err(|e| CommandError::from(e).context("Stem separation error"))
    })
    .await
    .map_err(|e| CommandError::from(e).context("Separation thread error"))??;

    // Store in SQLite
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
    state
        .db
        .get_stem_tracks(track_id)
        .await
        .map_err(CommandError::from)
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

/// Where stems start in place of the original track: what the caller asked for, else as it plays now.
pub(super) struct StemStart {
    pub(super) original_uri: Option<String>,
    pub(super) position: Option<Duration>,
    pub(super) playing: bool,
}

impl StemStart {
    /// Blocking: asks the engine.
    pub(super) fn new(
        engine: &AudioEngine,
        library_path: Option<String>,
        seek_position_ms: Option<u64>,
        start_playing: Option<bool>,
    ) -> Self {
        Self {
            original_uri: library_path
                .or_else(|| engine.current_uri())
                .or_else(|| engine.current_item().map(|item| item.uri)),
            position: seek_position_ms
                .map(Duration::from_millis)
                .or_else(|| engine.position())
                .map(stem_start_position),
            playing: start_playing.unwrap_or_else(|| engine.state() == PlaybackState::Playing),
        }
    }
}

/// Loads multi-track stem audio into the real-time audio pipeline.
#[tauri::command]
pub async fn load_track_stems(
    track_id: i64,
    seek_position_ms: Option<u64>,
    start_playing: Option<bool>,
    state: State<'_, AppState>,
) -> Result<StemMixerState, CommandError> {
    let stems = state.db.get_stem_tracks(track_id).await?.ok_or_else(|| {
        CommandError::not_found("No separated stems for this track. Start the separation first.")
    })?;

    let orig_track = state.db.get_track_by_id(track_id).await.ok().flatten();
    let library_path = orig_track.as_ref().map(|t| t.path.clone());

    let engine = state.engine.clone();
    let mixer_state = tokio::task::spawn_blocking(move || {
        let mixer_state = StemMixerState {
            enabled: true,
            ..engine.get_stem_mixer_state()
        };
        let start = StemStart::new(&engine, library_path, seek_position_ms, start_playing);
        engine.load_stems(
            &stems,
            mixer_state.clone(),
            start.original_uri,
            start.position,
            start.playing,
        )?;
        Ok::<_, CommandError>(mixer_state)
    })
    .await??;

    if let Some(track) = orig_track {
        let queue_item = QueueItem {
            id: format!("stems-track-{track_id}"),
            ..state.db.queue_item_for_track(&track).await
        };
        let state = state.inner().clone();
        tokio::task::spawn_blocking(move || {
            state.engine.set_active_item(queue_item.clone());
            crate::commands::playback::sync_mpris_from_queue_item(&queue_item, &state);
        })
        .await?;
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
        .run_in_order(move |state| state.engine.set_stem_mixer_state(state_payload))
        .await?
        .map_err(CommandError::from)
}

/// Returns current stem mixer volume levels and channel routing.
#[tauri::command]
pub async fn get_stem_mixer_state(
    state: State<'_, AppState>,
) -> Result<StemMixerState, CommandError> {
    // In turn: a mixer opened right after a change must show it.
    Ok(state
        .run_in_order(|state| state.engine.get_stem_mixer_state())
        .await?)
}
