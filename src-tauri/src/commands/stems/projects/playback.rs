//! Plays a stem project in place of the original track.

use super::super::models::{original_uri, show_item};
use super::*;
use audio_engine::stem_separator::stem_start_position;
use domain::PlaybackState;
use std::time::Duration;

/// Loads a stem project into the audio pipeline for playback. What the caller leaves out stays as
/// it is now.
#[tauri::command]
pub async fn load_stem_project(
    project_id: i64,
    master_volume: Option<f32>,
    seek_position_ms: Option<u64>,
    start_playing: Option<bool>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let project = require_project(&state, project_id).await?;
    if project.channels.is_empty() {
        return Err(CommandError::validation(
            "The project has no generated audio tracks",
        ));
    }

    let track = state.db.get_track_by_id(project.track_id).await;
    let track = track.ok().flatten();
    let library_path = track.as_ref().map(|track| track.path.clone());
    let channels = project.channels;
    state
        .try_blocking(move |state| {
            let engine = &state.engine;
            let position = seek_position_ms.map(Duration::from_millis);
            let position = position.or_else(|| engine.position());
            engine.load_stem_project_channels(
                project_id,
                &channels,
                master_volume.unwrap_or(1.0),
                original_uri(engine, library_path),
                position.map(stem_start_position),
                start_playing.unwrap_or_else(|| engine.state() == PlaybackState::Playing),
            )
        })
        .await?;

    if let Some(track) = track {
        let item = QueueItem {
            id: format!("stem-project-{project_id}"),
            title: project.title,
            artist: project.artist,
            ..track.to_queue_item(Some(project.album))
        };
        show_item(&state, item).await?;
    }
    Ok(())
}

/// Restores regular stereo single-track playback from multi-track stems.
#[tauri::command]
pub async fn restore_original_track(state: State<'_, AppState>) -> Result<(), CommandError> {
    let current = state
        .try_blocking(|state| {
            state.engine.restore_original_track()?;
            Ok::<_, CommandError>(state.engine.current_item())
        })
        .await?;

    if let Some(item) = current {
        let track = match item.track_id {
            Some(id) => state.db.get_track_by_id(id).await.ok().flatten(),
            None => None,
        };
        let restored = match track {
            Some(track) => Some(state.db.queue_item_for_track(&track).await),
            None => None,
        };
        state
            .run_blocking(move |state| {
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
                crate::commands::playback::sync_mpris_from_queue_item(&shown, state);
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
        .try_in_order(move |state| {
            state
                .engine
                .apply_stem_project_mix(&channels, master_volume)
        })
        .await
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
