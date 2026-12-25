//! Plays a stem project in place of the original track.

use super::super::models::StemStart;
use super::*;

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

    let library_path = orig_track.as_ref().map(|t| t.path.clone());
    let engine = state.engine.clone();
    let channels = project.channels;
    tokio::task::spawn_blocking(move || {
        let start = StemStart::new(&engine, library_path, seek_position_ms, start_playing);
        engine.load_stem_project_channels(
            project_id,
            &channels,
            master_volume.unwrap_or(1.0),
            start.original_uri,
            start.position,
            start.playing,
        )
    })
    .await??;

    if let Some(track) = orig_track {
        let queue_item = QueueItem {
            id: format!("stem-project-{project_id}"),
            title: project.title,
            artist: project.artist,
            ..track.to_queue_item(Some(project.album))
        };
        let state = state.inner().clone();
        tokio::task::spawn_blocking(move || {
            state.engine.set_active_item(queue_item.clone());
            crate::commands::playback::sync_mpris_from_queue_item(&queue_item, &state);
        })
        .await?;
    }
    Ok(())
}

/// Restores regular stereo single-track playback from multi-track stems.
#[tauri::command]
pub async fn restore_original_track(state: State<'_, AppState>) -> Result<(), CommandError> {
    let engine = state.engine.clone();
    let current = tokio::task::spawn_blocking(move || {
        engine.restore_original_track()?;
        Ok::<_, CommandError>(engine.current_item())
    })
    .await??;

    if let Some(item) = current {
        let restored = match item.track_id {
            Some(tid) => match state.db.get_track_by_id(tid).await {
                Ok(Some(track)) => Some(state.db.queue_item_for_track(&track).await),
                _ => None,
            },
            None => None,
        };
        let state = state.inner().clone();
        tokio::task::spawn_blocking(move || {
            let shown = match restored {
                Some(restored) => {
                    state.engine.update_item_metadata_by_uri(
                        &item.uri,
                        Some(&restored.title),
                        Some(&restored.artist),
                        restored.album.as_deref(),
                        (restored.duration_ms > 0).then_some(restored.duration_ms),
                    );
                    state.engine.current_item().unwrap_or(restored)
                }
                None => item,
            };
            crate::commands::playback::sync_mpris_from_queue_item(&shown, &state);
        })
        .await?;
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
        .run_in_order(move |state| {
            state
                .engine
                .apply_stem_project_mix(&channels, master_volume)
        })
        .await?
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
    // In turn: a mixer opened right after a change must show it.
    let mix = state
        .run_in_order(|state| state.engine.stem_project_mix())
        .await?;
    Ok(mix.map(|(channels, master_volume)| StemProjectLiveMix {
        channels,
        master_volume,
    }))
}
