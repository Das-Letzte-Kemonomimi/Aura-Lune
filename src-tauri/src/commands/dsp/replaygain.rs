//! ReplayGain settings and loudness scans.

use super::*;

#[derive(Debug, Clone, Serialize, Deserialize)]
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
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            info!("Tauri command: set_replaygain_config({:?})", config);
            state
                .engine
                .set_replaygain(config)
                .map_err(CommandError::from)?;
            crate::commands::integrations::search::loudness::set_analysis_enabled(
                config.mode != domain::replaygain::ReplayGainMode::Off,
            );
            Ok(())
        })
        .await?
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
        .map_err(CommandError::from)
}

/// Writes the tags of one track. Blocking. The player lets go of the file first where an open file
/// cannot be changed (Windows).
fn write_gain_tags(
    engine: &AudioEngine,
    path: &str,
    result: &ReplayGainAnalysisResult,
) -> Result<(), AnalysisError> {
    let file = audio_engine::uri::local_path(path);
    let released = super::super::paths::release_engine_handle_if_needed(engine, &file);
    let written = write_replaygain_tags_to_file(path, result.track_gain_db, result.track_peak);
    if let Some(guard) = released {
        guard.restore(engine, None);
    }
    written
}

#[tauri::command]
pub async fn scan_track_replaygain(
    track_id: i64,
    write_tags: bool,
    state: State<'_, AppState>,
) -> Result<ReplayGainAnalysisResult, CommandError> {
    info!(
        "Tauri command: scan_track_replaygain(track_id={}, write_tags={})",
        track_id, write_tags
    );
    let track =
        state.db.get_track_by_id(track_id).await?.ok_or_else(|| {
            CommandError::not_found(format!("Track with ID {track_id} not found"))
        })?;

    // Full track decode, off the Tokio threads.
    let path = track.path.clone();
    let result = tokio::task::spawn_blocking(move || analyze_track_replaygain(&path)).await??;

    // Write to the SQLite database
    let gain = result.track_gain_db;
    let peak = result.track_peak;
    state
        .db
        .update_track_replaygain(track_id, gain, peak)
        .await?;

    // Optional tag write to the file
    if write_tags {
        let path = track.path.clone();
        let engine = state.engine.clone();
        let written = {
            let result = result.clone();
            tokio::task::spawn_blocking(move || write_gain_tags(&engine, &path, &result)).await?
        };
        if let Err(e) = written {
            warn!("Failed to write ReplayGain tags to {}: {}", track.path, e);
        }
    }

    Ok(result)
}

#[tauri::command]
pub async fn scan_library_replaygain(
    write_tags: bool,
    state: State<'_, AppState>,
) -> Result<ReplayGainScanSummaryDto, CommandError> {
    info!(
        "Tauri command: scan_library_replaygain(write_tags={})",
        write_tags
    );
    let tracks = state.db.list_tracks().await?;

    let total_tracks = tracks.len();
    let mut scanned = 0;
    let mut errors = 0;

    for track in tracks {
        // Analysis (full decode) and tag write off the Tokio threads.
        let path = track.path.clone();
        let engine = state.engine.clone();
        let analyzed = tokio::task::spawn_blocking(move || {
            let res = analyze_track_replaygain(&path)?;
            if write_tags && let Err(err) = write_gain_tags(&engine, &path, &res) {
                warn!("Failed to write ReplayGain tags for {}: {}", path, err);
            }
            Ok::<_, audio_engine::AnalysisError>(res)
        })
        .await?;
        match analyzed {
            Ok(res) => {
                if let Err(err) = state
                    .db
                    .update_track_replaygain(track.id, res.track_gain_db, res.track_peak)
                    .await
                {
                    warn!(
                        "Failed to persist ReplayGain metadata for {}: {}",
                        track.path, err
                    );
                    errors += 1;
                } else {
                    scanned += 1;
                }
            }
            Err(err) => {
                warn!("ReplayGain analysis error for {}: {}", track.path, err);
                errors += 1;
            }
        }
    }

    Ok(ReplayGainScanSummaryDto {
        total_tracks,
        scanned,
        errors,
    })
}
