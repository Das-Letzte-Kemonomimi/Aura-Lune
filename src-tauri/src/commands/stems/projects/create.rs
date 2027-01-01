//! Separates a track into a new stem project.

use super::*;
use crate::commands::library::require_track;
use tauri::AppHandle;

#[derive(Clone, Serialize)]
struct StemProjectProgressPayload {
    project_id: i64,
    progress: f32,
    message: String,
    status: StemProjectStatus,
}

/// What the separation in the background needs.
struct Separation {
    project_id: i64,
    track_path: String,
    track_hash: String,
    requested_packs: Vec<String>,
}

/// Creates a new Moises-style multi-track stem project.
#[tauri::command]
pub async fn create_stem_project(
    track_id: i64,
    title: Option<String>,
    requested_packs: Vec<String>,
    app_handle: AppHandle,
    state: State<'_, AppState>,
) -> Result<StemProject, CommandError> {
    let track = require_track(&state.db, track_id).await?;
    let track_path = track.path;
    // SHA-256 of the whole audio file (hundreds of MB for hi-res), off the Tokio threads.
    let hash_path = track_path.clone();
    let track_hash = state
        .try_blocking(move |_| audio_engine::cached_file_sha256(Path::new(&hash_path)))
        .await
        .map_err(|e| e.context("SHA-256 computation error"))?;

    let album = match track.album_id {
        Some(id) => {
            let album = state.db.get_album_by_id(id).await.ok().flatten();
            album.map(|album| album.title)
        }
        None => track.album_artist,
    };
    let model_name = if requested_packs.is_empty() {
        audio_engine::BUILT_IN_STEM_ENGINE_ID.to_string()
    } else {
        requested_packs.join(", ")
    };
    let now = crate::clock::unix_secs().to_string();
    let new_project = StemProject {
        id: 0,
        track_id,
        track_hash: track_hash.clone(),
        title: title.unwrap_or_else(|| format!("{} (Stem Project)", track.title)),
        artist: track.artist,
        album: album.unwrap_or_else(|| "Unknown Album".to_string()),
        cover_uri: None,
        status: StemProjectStatus::Queued,
        progress: 0.0,
        model_name,
        disk_size_bytes: 0,
        channels: Vec::new(),
        active_mix_name: Some("Default (0 dB)".to_string()),
        created_at: now.clone(),
        updated_at: now,
    };
    let project_id = state.db.create_stem_project(&new_project).await?;
    let created = state
        .db
        .get_stem_project(project_id)
        .await?
        .ok_or_else(|| CommandError::internal("Failed to read the newly created project"))?;

    let separation = Separation {
        project_id,
        track_path,
        track_hash,
        requested_packs,
    };
    tokio::spawn(separate(state.inner().clone(), app_handle, separation));
    Ok(created)
}

/// Separates the channels of a project and notes how it went.
async fn separate(state: AppState, app: AppHandle, separation: Separation) {
    let project_id = separation.project_id;
    let emit = move |progress, status, message: String| {
        let payload = StemProjectProgressPayload {
            project_id,
            progress,
            message,
            status,
        };
        let _ = app.emit("auralune://stem-project-progress", payload);
    };
    let _ = state
        .db
        .update_stem_project_status(project_id, StemProjectStatus::Separating, 0.05, 0)
        .await;

    let emit_progress = emit.clone();
    let separated = tokio::task::spawn_blocking(move || {
        StemSeparator::separate_stem_project(
            &separation.track_path,
            project_id,
            &separation.track_hash,
            &separation.requested_packs,
            Some(Box::new(move |progress, message| {
                emit_progress(progress, StemProjectStatus::Separating, message.to_string());
            })),
        )
    });
    let saved = match separated.await {
        Ok(Ok(channels)) => save_channels(&state, project_id, &channels)
            .await
            .map_err(|e| format!("Failed to save the separated stems: {e}")),
        Ok(Err(e)) => Err(format!("Separation error: {e}")),
        Err(e) => Err(format!("Separation worker thread crashed: {e}")),
    };
    let (status, progress, size_bytes, message) = match saved {
        Ok(size_bytes) => {
            let message = "Stem separation finished".to_string();
            (StemProjectStatus::Ready, 1.0, size_bytes, message)
        }
        Err(message) => (StemProjectStatus::Failed, 0.0, 0, message),
    };
    let _ = state
        .db
        .update_stem_project_status(project_id, status, progress, size_bytes)
        .await;
    emit(progress, status, message);
}

/// Stores the channels of a project and returns how much room their files take.
async fn save_channels(
    state: &AppState,
    project_id: i64,
    channels: &[StemChannel],
) -> Result<u64, CommandError> {
    state
        .db
        .save_stem_project_channels(project_id, channels)
        .await?;
    let mut size_bytes = 0;
    for channel in channels {
        let meta = tokio::fs::metadata(&channel.file_path).await;
        size_bytes += meta.map_or(0, |meta| meta.len());
    }
    Ok(size_bytes)
}
