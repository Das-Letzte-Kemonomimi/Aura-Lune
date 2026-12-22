//! Multi-track stem studio projects, mix presets, playback and ZIP export.

use super::super::error::CommandError;
use crate::AppState;
use audio_engine::{get_stem_projects_cache_dir, StemSeparator};
use domain::{
    PlaybackState, QueueItem, StemChannel, StemProject, StemProjectMix, StemProjectStatus,
};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::{Emitter, State};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StemProjectProgressPayload {
    pub project_id: i64,
    pub progress: f32,
    pub message: String,
    pub status: String,
}

/// Creates a new Moises-style multi-track stem project.
#[tauri::command]
pub async fn create_stem_project(
    track_id: i64,
    title: Option<String>,
    requested_packs: Vec<String>,
    app_handle: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<StemProject, CommandError> {
    let track =
        state.db.get_track_by_id(track_id).await?.ok_or_else(|| {
            CommandError::not_found(format!("Track with ID {track_id} not found"))
        })?;

    let track_path = track.path.clone();
    // SHA-256 of the whole audio file (hundreds of MB for hi-res), off the Tokio threads.
    let hash_path = track_path.clone();
    let track_hash = tokio::task::spawn_blocking(move || {
        audio_engine::cached_file_sha256(Path::new(&hash_path))
    })
    .await
    .map_err(|e| CommandError::internal(format!("SHA-256 computation interrupted: {e}")))?
    .map_err(|e| CommandError::from(e).context("SHA-256 computation error"))?;

    let album_title = if let Some(a_id) = track.album_id {
        state
            .db
            .get_album_by_id(a_id)
            .await
            .ok()
            .flatten()
            .map(|a| a.title)
            .unwrap_or_else(|| "Unknown Album".to_string())
    } else {
        track
            .album_artist
            .clone()
            .unwrap_or_else(|| "Unknown Album".to_string())
    };

    let project_title = title.unwrap_or_else(|| format!("{} (Stem Project)", track.title));
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
        .to_string();

    let new_project = StemProject {
        id: 0,
        track_id,
        track_hash: track_hash.clone(),
        title: project_title,
        artist: track.artist,
        album: album_title,
        cover_uri: None,
        status: StemProjectStatus::Queued,
        progress: 0.0,
        model_name: if requested_packs.is_empty() {
            "pack_dsp_cascade".to_string()
        } else {
            requested_packs.join(", ")
        },
        disk_size_bytes: 0,
        channels: Vec::new(),
        active_mix_name: Some("Default (0 dB)".to_string()),
        created_at: now.clone(),
        updated_at: now,
    };

    let project_id = state.db.create_stem_project(&new_project).await?;

    let mut created = state
        .db
        .get_stem_project(project_id)
        .await?
        .ok_or_else(|| CommandError::internal("Failed to read the newly created project"))?;

    // Asynchronous cascaded separation task in the background
    let db_clone = state.db.clone();
    let app_handle_clone = app_handle.clone();
    let requested_packs_clone = requested_packs.clone();

    tokio::task::spawn(async move {
        let _ = db_clone
            .update_stem_project_status(project_id, StemProjectStatus::Separating, 0.05, 0)
            .await;

        let emitter_for_blocking = app_handle_clone.clone();
        let sep_res = tokio::task::spawn_blocking(move || {
            let app_emitter = emitter_for_blocking;
            StemSeparator::separate_stem_project(
                &track_path,
                project_id,
                &track_hash,
                &requested_packs_clone,
                Some(Box::new(move |progress, message| {
                    let _ = app_emitter.emit(
                        "auralune://stem-project-progress",
                        StemProjectProgressPayload {
                            project_id,
                            progress,
                            message: message.to_string(),
                            status: "separating".to_string(),
                        },
                    );
                })),
            )
        })
        .await;

        match sep_res {
            Ok(Ok(channels)) => {
                let _ = db_clone
                    .save_stem_project_channels(project_id, &channels)
                    .await;

                let mut total_size = 0u64;
                for ch in &channels {
                    if let Ok(meta) = std::fs::metadata(&ch.file_path) {
                        total_size += meta.len();
                    }
                }

                let _ = db_clone
                    .update_stem_project_status(
                        project_id,
                        StemProjectStatus::Ready,
                        1.0,
                        total_size,
                    )
                    .await;

                let _ = app_handle_clone.emit(
                    "auralune://stem-project-progress",
                    StemProjectProgressPayload {
                        project_id,
                        progress: 1.0,
                        message: "Stem separation finished".to_string(),
                        status: "ready".to_string(),
                    },
                );
            }
            Ok(Err(e)) => {
                let _ = db_clone
                    .update_stem_project_status(project_id, StemProjectStatus::Failed, 0.0, 0)
                    .await;

                let _ = app_handle_clone.emit(
                    "auralune://stem-project-progress",
                    StemProjectProgressPayload {
                        project_id,
                        progress: 0.0,
                        message: format!("Separation error: {e}"),
                        status: "failed".to_string(),
                    },
                );
            }
            Err(join_err) => {
                let _ = db_clone
                    .update_stem_project_status(project_id, StemProjectStatus::Failed, 0.0, 0)
                    .await;

                let _ = app_handle_clone.emit(
                    "auralune://stem-project-progress",
                    StemProjectProgressPayload {
                        project_id,
                        progress: 0.0,
                        message: format!("Separation worker thread crashed: {join_err}"),
                        status: "failed".to_string(),
                    },
                );
            }
        }
    });

    created.id = project_id;
    Ok(created)
}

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
    if cache_dir.exists() {
        let _ = tokio::task::spawn_blocking(move || std::fs::remove_dir_all(&cache_dir)).await;
    }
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

/// Loads a stem project into the audio pipeline for playback.
#[tauri::command]
pub async fn load_stem_project(
    project_id: i64,
    master_volume: Option<f32>,
    seek_position_ms: Option<u64>,
    start_playing: Option<bool>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let project = state
        .db
        .get_stem_project(project_id)
        .await?
        .ok_or_else(|| {
            CommandError::not_found(format!("Project with ID {project_id} not found"))
        })?;

    if project.channels.is_empty() {
        return Err(CommandError::validation(
            "The project has no generated audio tracks",
        ));
    }

    let orig_track = state
        .db
        .get_track_by_id(project.track_id)
        .await
        .ok()
        .flatten();

    let orig_uri = orig_track
        .as_ref()
        .map(|t| t.path.clone())
        .or_else(|| state.engine.current_uri())
        .or_else(|| state.engine.current_item().map(|it| it.uri));

    let m_vol = master_volume.unwrap_or(1.0);
    let cur_pos = seek_position_ms
        .map(std::time::Duration::from_millis)
        .or_else(|| state.engine.position());
    let auto_play = start_playing.unwrap_or_else(|| state.engine.state() == PlaybackState::Playing);

    let engine = state.engine.clone();
    let channels_clone = project.channels.clone();
    let orig_uri_clone = orig_uri.clone();
    tokio::task::spawn_blocking(move || {
        engine.load_stem_project_channels(
            project_id,
            &channels_clone,
            m_vol,
            orig_uri_clone,
            cur_pos,
            auto_play,
        )
    })
    .await??;

    if let Some(track) = orig_track {
        let queue_item = QueueItem {
            id: format!("stem-project-{project_id}"),
            track_id: Some(track.id),
            uri: orig_uri.unwrap_or_else(|| track.path.clone()),
            title: project.title.clone(),
            artist: project.artist.clone(),
            album: Some(project.album.clone()),
            duration_ms: track.duration_ms.max(0) as u64,
        };
        state.engine.set_active_item(queue_item.clone());
        crate::commands::playback::sync_mpris_from_queue_item(&queue_item, &state);
    }
    Ok(())
}

/// Restores regular stereo single-track playback from multi-track stems.
#[tauri::command]
pub async fn restore_original_track(state: State<'_, AppState>) -> Result<(), CommandError> {
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || engine.restore_original_track()).await??;

    if let Some(mut item) = state.engine.current_item() {
        if let Some(tid) = item.track_id {
            if let Ok(Some(track)) = state.db.get_track_by_id(tid).await {
                let restored = state.db.queue_item_for_track(&track).await;
                state.engine.update_item_metadata_by_uri(
                    &item.uri,
                    Some(&restored.title),
                    Some(&restored.artist),
                    restored.album.as_deref(),
                    (restored.duration_ms > 0).then_some(restored.duration_ms),
                );
                item = state.engine.current_item().unwrap_or(restored);
            }
        }
        crate::commands::playback::sync_mpris_from_queue_item(&item, &state);
    }
    state.session_saver.request_save();
    Ok(())
}

/// Updates live channel volumes in real-time during stem project playback.
#[tauri::command]
pub async fn apply_stem_project_mix(
    channels: Vec<StemChannel>,
    master_volume: f32,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .engine
        .apply_stem_project_mix(&channels, master_volume)
        .map_err(CommandError::from)
}

/// The mix of the Stem Project being played, as it is heard.
#[derive(Clone, Serialize)]
pub struct StemProjectLiveMix {
    pub channels: Vec<StemChannel>,
    pub master_volume: f32,
}

/// Returns the playing Stem Project's mix, including fader moves that were not saved.
#[tauri::command]
pub async fn get_stem_project_live_mix(
    state: State<'_, AppState>,
) -> Result<Option<StemProjectLiveMix>, CommandError> {
    Ok(state
        .engine
        .stem_project_mix()
        .map(|(channels, master_volume)| StemProjectLiveMix {
            channels,
            master_volume,
        }))
}

/// Packages project stems and metadata into a ZIP file.
#[tauri::command]
pub async fn export_stem_project_zip(
    project_id: i64,
    export_path: String,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    let resolved = super::super::paths::ensure_writable(Path::new(&export_path))?;
    let target = resolved.to_string_lossy().into_owned();
    let project = state
        .db
        .get_stem_project(project_id)
        .await?
        .ok_or_else(|| {
            CommandError::not_found(format!("Project with ID {project_id} not found"))
        })?;

    tokio::task::spawn_blocking(move || {
        let proj_dir = get_stem_projects_cache_dir().join(project_id.to_string());
        if !proj_dir.exists() {
            return Err(CommandError::not_found(
                "The project's stem directory does not exist on disk",
            ));
        }

        let json_str = serde_json::to_string_pretty(&project)?;
        std::fs::write(proj_dir.join("project.json"), json_str)
            .map_err(|e| CommandError::from(e).context("Failed to write project.json"))?;

        // Pack into a fresh temp file with the workspace `zip` crate (no external `zip` CLI)
        // and replace the target only on success (no old entries or half-written files).
        static ZIP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        let seq = ZIP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let partial = format!("{target}.partial.{}.{seq}.zip", std::process::id());
        let _ = std::fs::remove_file(&partial);
        let pack_res = (|| -> Result<(), CommandError> {
            let file = std::fs::File::create(&partial)
                .map_err(|e| CommandError::from(e).context("Failed to create ZIP archive"))?;
            let mut zip = zip::ZipWriter::new(file);
            let options = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            for entry in walkdir::WalkDir::new(&proj_dir).follow_links(false) {
                let entry = entry.map_err(|e| {
                    CommandError::new(
                        super::super::error::ErrorCode::Io,
                        format!("Failed to read project folder: {e}"),
                    )
                })?;
                let path = entry.path();
                if path == proj_dir || !entry.file_type().is_file() {
                    continue;
                }
                let rel = path.strip_prefix(&proj_dir).map_err(|e| {
                    CommandError::internal(format!("Failed to compute archive path: {e}"))
                })?;
                let name = rel
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy())
                    .collect::<Vec<_>>()
                    .join("/");
                zip.start_file(&name, options).map_err(|e| {
                    CommandError::new(
                        super::super::error::ErrorCode::Io,
                        format!("ZIP packing error: {e}"),
                    )
                })?;
                let mut src = std::fs::File::open(path)
                    .map_err(|e| CommandError::from(e).context("Failed to read project file"))?;
                std::io::copy(&mut src, &mut zip)
                    .map_err(|e| CommandError::from(e).context("ZIP packing error"))?;
            }
            let file = zip.finish().map_err(|e| {
                CommandError::new(
                    super::super::error::ErrorCode::Io,
                    format!("ZIP packing error: {e}"),
                )
            })?;
            file.sync_all()
                .map_err(|e| CommandError::from(e).context("Failed to flush ZIP archive"))?;
            drop(file);
            Ok(())
        })();
        if let Err(err) = pack_res {
            let _ = std::fs::remove_file(&partial);
            return Err(err);
        }
        std::fs::rename(&partial, &target).map_err(|e| {
            let _ = std::fs::remove_file(&partial);
            CommandError::from(e).context("Failed to write the ZIP archive")
        })?;

        Ok(target)
    })
    .await?
}
