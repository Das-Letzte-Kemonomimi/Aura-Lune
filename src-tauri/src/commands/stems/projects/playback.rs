//! Plays a stem project in place of the original track.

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
        if let Some(tid) = item.track_id
            && let Ok(Some(track)) = state.db.get_track_by_id(tid).await
        {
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
