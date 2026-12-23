//! Separates a track into a new stem project.

use super::*;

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
                    if let Ok(meta) = tokio::fs::metadata(&ch.file_path).await {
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
