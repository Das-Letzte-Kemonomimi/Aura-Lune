//! Discovery: progress of the sound analysis, radio started from a song, and playlists made
//! from a description.

use super::error::CommandError;
use super::queue::{after_track_switch, persist_queue_state};
use crate::setup::autoplay::{queue_items, song_radio};
use crate::setup::sound_analysis::SOUND_ANALYSIS_SETTING;
use crate::AppState;
use audio_engine::sound_models::{installed_model, SOUND_MODEL_ID};
use domain::describe::{pick_tracks, read_description, SoundMatch};
use domain::queue::QueueItem;
use domain::smart_playlist::SmartTrack;
use serde::{Deserialize, Serialize};
use std::sync::{Arc, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use storage::SmartTrackRow;
use tauri::State;

/// Longest description accepted, in characters.
const MAX_DESCRIPTION: usize = 300;

fn since_epoch() -> Duration {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
}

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
    /// Matched by tags because the sound model is not installed.
    pub model_missing: bool,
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
    let now = since_epoch();
    let radio = song_radio(
        &state.db,
        track_id,
        i64::try_from(now.as_secs()).unwrap_or(i64::MAX),
        now.as_nanos() as u64,
    )
    .await?
    .ok_or_else(|| CommandError::not_found("The track is not in the library"))?;
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<SongRadioDto, CommandError> {
        let started = SongRadioDto {
            track_count: radio.items.len(),
            by_sound: radio.by_sound,
            model_missing: !radio.by_sound && installed_model(SOUND_MODEL_ID).is_none(),
        };
        let active = state
            .engine
            .set_queue_with_position(radio.items, Some(0), None)?;
        after_track_switch(&state, active.as_ref());
        persist_queue_state(&state);
        Ok(started)
    })
    .await?
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DescribedPlaylistDto {
    pub tracks: Vec<QueueItem>,
    /// The parts of the description that became filters, as typed.
    pub filters: Vec<String>,
    /// Whether the rest of it could be matched by sound.
    pub sound: SoundMatch,
}

/// Finds library tracks that fit a description such as "rainy night, soft vocals". Everything
/// happens on this computer.
#[tauri::command]
pub async fn describe_playlist(
    description: String,
    state: State<'_, AppState>,
) -> Result<DescribedPlaylistDto, CommandError> {
    let description = description.trim().to_string();
    if description.is_empty() || description.chars().count() > MAX_DESCRIPTION {
        return Err(CommandError::validation(format!(
            "Describe the playlist in 1 to {MAX_DESCRIPTION} characters"
        )));
    }
    let records = state.db.list_smart_tracks().await?;
    let text_encoder = state.text_encoder.clone();
    let (records, request, target) =
        tokio::task::spawn_blocking(move || -> Result<_, CommandError> {
            let genres = records.iter().filter_map(SmartTrackRow::genre);
            let request = read_description(&description, genres);
            let target = if request.sound.is_empty() {
                None
            } else {
                text_encoder.embed(&request.sound)?
            };
            Ok((records, request, target))
        })
        .await??;
    let sounds = match target {
        Some(_) => state.db.sound_matrix(SOUND_MODEL_ID).await?,
        None => Arc::default(),
    };
    let now = i64::try_from(since_epoch().as_secs()).unwrap_or(i64::MAX);
    let (request, found) = tokio::task::spawn_blocking(move || {
        let tracks: Vec<SmartTrack<'_>> = records.iter().map(SmartTrack::from).collect();
        let sounds = sounds.read().unwrap_or_else(PoisonError::into_inner);
        let found = pick_tracks(&request, &tracks, target.as_deref(), &sounds, now);
        (request, found)
    })
    .await?;
    Ok(DescribedPlaylistDto {
        tracks: queue_items(&state.db, &found.track_ids, "describe").await?,
        filters: request.understood,
        sound: found.sound,
    })
}
