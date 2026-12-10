//! Discovery: progress of the sound analysis, and radio started from a song.

use super::error::CommandError;
use super::queue::{after_track_switch, persist_queue_state};
use crate::setup::autoplay::song_radio;
use crate::setup::sound_analysis::SOUND_ANALYSIS_SETTING;
use crate::AppState;
use audio_engine::sound_models::{installed_model, SOUND_MODEL_ID};
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SoundAnalysisStatusDto {
    pub model_installed: bool,
    pub enabled: bool,
    pub running: bool,
    pub analysed: i64,
    /// Files that could not be decoded.
    pub failed: i64,
    pub total: i64,
    /// Why the model stopped working, if it did.
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SongRadioDto {
    pub track_count: usize,
    /// Whether the songs were matched by sound, not only by their tags.
    pub by_sound: bool,
}

#[tauri::command]
pub async fn get_sound_analysis_status(
    state: State<'_, AppState>,
) -> Result<SoundAnalysisStatusDto, CommandError> {
    let counts = state.db.embedding_counts(SOUND_MODEL_ID).await?;
    let model_installed =
        tokio::task::spawn_blocking(|| installed_model(SOUND_MODEL_ID).is_some()).await?;
    Ok(SoundAnalysisStatusDto {
        model_installed,
        enabled: state.sound_analysis.is_enabled(),
        running: state.sound_analysis.is_running(),
        analysed: counts.analysed,
        failed: counts.failed,
        total: counts.total,
        error: state.sound_analysis.error(),
    })
}

/// Pauses or resumes the background analysis. Resuming also retries a failed model.
#[tauri::command]
pub async fn set_sound_analysis_enabled(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .db
        .set_app_setting(
            SOUND_ANALYSIS_SETTING,
            if enabled { "true" } else { "false" },
        )
        .await?;
    state.sound_analysis.set_enabled(enabled);
    Ok(())
}

/// Replaces the queue with the song followed by similar ones, and plays it.
#[tauri::command]
pub async fn start_song_radio(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<SongRadioDto, CommandError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let radio = song_radio(
        &state.db,
        track_id,
        i64::try_from(now.as_secs()).unwrap_or(i64::MAX),
        now.as_nanos() as u64,
    )
    .await?
    .ok_or_else(|| CommandError::not_found("The track is not in the library"))?;
    let started = SongRadioDto {
        track_count: radio.items.len(),
        by_sound: radio.by_sound,
    };
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<SongRadioDto, CommandError> {
        let active = state
            .engine
            .set_queue_with_position(radio.items, Some(0), None)?;
        after_track_switch(&state, active.as_ref());
        persist_queue_state(&state);
        Ok(started)
    })
    .await?
}
