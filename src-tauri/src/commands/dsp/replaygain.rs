//! ReplayGain settings and loudness scans.

use crate::AppState;
use crate::commands::error::CommandError;
use crate::commands::integrations::search::loudness;
use crate::commands::library::require_track;
use crate::commands::paths::release_engine_handle_if_needed;
use audio_engine::{
    AnalysisError, AudioEngine, ReplayGainAnalysisResult, analyze_track_replaygain,
    write_replaygain_tags_to_file,
};
use domain::replaygain::{ReplayGainConfig, ReplayGainMode};
use serde::Serialize;
use tauri::State;
use tracing::{info, warn};

#[derive(Debug, Serialize)]
pub struct ReplayGainScanSummaryDto {
    pub total_tracks: usize,
    pub scanned: usize,
    pub errors: usize,
}

#[tauri::command]
pub async fn set_replaygain_config(
    config: ReplayGainConfig,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_replaygain_config({config:?})");
    state
        .try_in_order(move |state| {
            state.engine.set_replaygain(config)?;
            loudness::set_analysis_enabled(config.mode != ReplayGainMode::Off);
            Ok::<_, CommandError>(())
        })
        .await
}

#[tauri::command]
pub async fn apply_auto_replaygain(
    is_same_album: bool,
    is_shuffle: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| {
            state
                .engine
                .apply_auto_replaygain(is_same_album, is_shuffle);
        })
        .await
}

/// Writes the tags of one track. Blocking. The player lets go of the file first where an open file
/// cannot be changed (Windows).
fn write_gain_tags(
    engine: &AudioEngine,
    path: &str,
    result: &ReplayGainAnalysisResult,
) -> Result<(), AnalysisError> {
    let file = audio_engine::uri::local_path(path);
    let released = release_engine_handle_if_needed(engine, &file);
    let written = write_replaygain_tags_to_file(path, result.track_gain_db, result.track_peak);
    if let Some(guard) = released {
        guard.restore(engine, None);
    }
    written
}

/// Measures one track (a full decode), saves the result and, if asked, writes it to the file's tags.
async fn scan_replaygain(
    state: &AppState,
    track_id: i64,
    path: String,
    write_tags: bool,
) -> Result<ReplayGainAnalysisResult, CommandError> {
    let result = state
        .try_blocking(move |state| {
            let result = analyze_track_replaygain(&path)?;
            if write_tags && let Err(e) = write_gain_tags(&state.engine, &path, &result) {
                warn!("Failed to write ReplayGain tags to {path}: {e}");
            }
            Ok::<_, AnalysisError>(result)
        })
        .await?;
    state
        .db
        .update_track_replaygain(track_id, result.track_gain_db, result.track_peak)
        .await?;
    Ok(result)
}

#[tauri::command]
pub async fn scan_track_replaygain(
    track_id: i64,
    write_tags: bool,
    state: State<'_, AppState>,
) -> Result<ReplayGainAnalysisResult, CommandError> {
    info!("Tauri command: scan_track_replaygain(track_id={track_id}, write_tags={write_tags})");
    let track = require_track(&state.db, track_id).await?;
    scan_replaygain(&state, track_id, track.path, write_tags).await
}

#[tauri::command]
pub async fn scan_library_replaygain(
    write_tags: bool,
    state: State<'_, AppState>,
) -> Result<ReplayGainScanSummaryDto, CommandError> {
    info!("Tauri command: scan_library_replaygain(write_tags={write_tags})");
    let tracks = state.db.list_tracks().await?;
    let total_tracks = tracks.len();
    let mut errors = 0;
    for track in tracks {
        if let Err(e) = scan_replaygain(&state, track.id, track.path.clone(), write_tags).await {
            warn!("ReplayGain scan failed for {}: {e}", track.path);
            errors += 1;
        }
    }
    Ok(ReplayGainScanSummaryDto {
        total_tracks,
        scanned: total_tracks - errors,
        errors,
    })
}
