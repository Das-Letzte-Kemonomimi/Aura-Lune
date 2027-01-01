//! Music analysis: BPM, key, chords and MIDI transcription (waveforms: [`super::waveform`]).

use super::error::CommandError;
use super::integrations::search::cache_meta::resolve_provider_audio_path;
use super::paths::{ensure_readable_async, is_web_url};
use super::playback::is_provider_uri;
use super::waveform::allowed_waveform_extensions;
use crate::AppState;
use crate::setup::tempo_analysis::TEMPO_ANALYSIS_SETTING;
use audio_engine::analysis::{CAMELOT_MAJOR, CAMELOT_MINOR, parse_musical_key};
use audio_engine::{
    AnalysisError, CHORD_ANALYZER_VERSION, TRANSCRIPTION_ANALYZER_VERSION, TrackKeyBpm,
    analyze_track_chords_and_grid, analyze_track_transcription, export_chords_to_chordpro,
    export_chords_to_json, export_chords_to_text, export_transcription_to_midi,
    get_analysis_capabilities as engine_get_analysis_capabilities, parse_chord_symbol,
};
use domain::analysis::{
    AnalysisCapabilities, ChordSegment, TrackChordsData, TrackTranscriptionData,
};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use storage::{Database, NewTrackChords};
use tauri::State;

/// The local audio file behind a track the UI wants analysed: a file on disk, or the cached
/// download of a streaming provider track. Live radio never ends, so there is nothing to analyse.
pub(super) async fn resolve_analysis_source(
    state: &AppState,
    path: &str,
) -> Result<PathBuf, CommandError> {
    if is_web_url(path) {
        return Err(CommandError::validation("Live radio cannot be analysed."));
    }
    let is_provider_uri = is_provider_uri(path);
    let local = if is_provider_uri {
        resolve_provider_audio_path(state, path).await?
    } else {
        audio_engine::uri::local_path(path)
    };
    ensure_readable_async(local, allowed_waveform_extensions(is_provider_uri)).await
}

/// Runs one of the engine's analyses on a track. `what` names it in errors.
async fn analyse<T: Send + 'static>(
    state: &AppState,
    path: &str,
    what: &'static str,
    analysis: impl FnOnce(&str) -> Result<T, AnalysisError> + Send + 'static,
) -> Result<T, CommandError> {
    let resolved = resolve_analysis_source(state, path).await?;
    let result = state.run_blocking(move |_| analysis(&resolved.to_string_lossy()));
    result
        .await?
        .map_err(|e| CommandError::from(e).context(what))
}

/// The tempo and key that are stored for a track.
async fn stored_key_bpm(db: &Database, track_id: i64) -> Option<TrackKeyBpm> {
    let (bpm, key_name) = db.get_track_key_bpm(track_id).await.ok()??;
    let (base_key_index, is_minor) = parse_musical_key(&key_name)?;
    let camelot = if is_minor {
        CAMELOT_MINOR
    } else {
        CAMELOT_MAJOR
    };
    Some(TrackKeyBpm {
        bpm,
        key_name,
        camelot: camelot[base_key_index].to_string(),
        base_key_index,
        is_minor,
        source: "database".to_string(),
    })
}

#[tauri::command]
pub async fn detect_track_key_bpm(
    path: String,
    track_id: Option<i64>,
    force_recompute: bool,
    state: State<'_, AppState>,
) -> Result<TrackKeyBpm, CommandError> {
    if let Some(id) = track_id.filter(|_| !force_recompute)
        && let Some(stored) = stored_key_bpm(&state.db, id).await
    {
        return Ok(stored);
    }
    let analysis = audio_engine::analyze_track_key_bpm;
    let found = analyse(&state, &path, "Analysis error", analysis).await?;
    if let Some(id) = track_id {
        let _ = state
            .db
            .update_track_key_bpm(id, found.bpm, &found.key_name)
            .await;
    }
    Ok(found)
}

#[tauri::command]
pub async fn save_track_key_bpm(
    track_id: i64,
    bpm: f64,
    key_name: String,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    Ok(state
        .db
        .update_track_key_bpm(track_id, bpm, &key_name)
        .await?)
}

/// Progress of the background tempo and key analysis.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TempoAnalysisStatusDto {
    pub enabled: bool,
    pub running: bool,
    pub analysed: i64,
    /// Tracks without a clear tempo or key.
    pub unclear: i64,
    pub total: i64,
}

#[tauri::command]
pub async fn get_tempo_analysis_status(
    state: State<'_, AppState>,
) -> Result<TempoAnalysisStatusDto, CommandError> {
    let counts = state.db.tempo_key_counts().await?;
    Ok(TempoAnalysisStatusDto {
        enabled: state.tempo_analysis.is_enabled(),
        running: state.tempo_analysis.is_running(),
        analysed: counts.analysed,
        unclear: counts.unclear,
        total: counts.total,
    })
}

/// Pauses or resumes the background tempo and key analysis.
#[tauri::command]
pub async fn set_tempo_analysis_enabled(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .db
        .set_app_setting(TEMPO_ANALYSIS_SETTING, &enabled.to_string())
        .await?;
    state.tempo_analysis.set_enabled(enabled);
    Ok(())
}

#[tauri::command]
pub async fn get_analysis_capabilities() -> Result<AnalysisCapabilities, CommandError> {
    Ok(engine_get_analysis_capabilities())
}

/// Applies manual chord corrections (matched by `start_ms`) on top of the analysis result.
fn apply_chord_overrides(chords: &mut [ChordSegment], overrides: &[ChordSegment]) {
    for ov in overrides {
        let (root, quality) = parse_chord_symbol(&ov.chord);
        for ch in chords.iter_mut().filter(|ch| ch.start_ms == ov.start_ms) {
            ch.chord = ov.chord.clone();
            ch.quality = quality.to_string();
            if quality != "N" {
                ch.root_note = root.clone();
            }
        }
    }
}

/// Fills in tempo/key for cache entries from before migration v2, using the track tags.
async fn track_bpm_and_key(db: &Database, track_id: i64) -> (Option<f64>, Option<String>) {
    match db.get_track_by_id(track_id).await {
        Ok(Some(track)) => (track.bpm, track.initial_key),
        _ => (None, None),
    }
}

/// The stored chords of a track, unless there are none or they are corrupted.
async fn stored_chords(db: &Database, id: i64) -> Result<Option<TrackChordsData>, CommandError> {
    let cached = db.get_track_chords(id, CHORD_ANALYZER_VERSION).await?;
    let Some(cached) = cached else {
        return Ok(None);
    };
    let (Ok(beat_grid), Ok(mut chords)) = (
        serde_json::from_str(&cached.beat_grid_json),
        serde_json::from_str::<Vec<ChordSegment>>(&cached.chords_json),
    ) else {
        return Ok(None);
    };
    let overrides = cached.user_overrides_json.as_deref();
    if let Some(Ok(overrides)) = overrides.map(serde_json::from_str::<Vec<ChordSegment>>) {
        apply_chord_overrides(&mut chords, &overrides);
    }

    let (mut bpm, mut key) = (cached.bpm, cached.musical_key);
    if bpm.is_none() || key.is_none() {
        let (tag_bpm, tag_key) = track_bpm_and_key(db, id).await;
        bpm = bpm.or(tag_bpm);
        key = key.or(tag_key);
    }
    Ok(Some(TrackChordsData {
        track_id: id,
        file_hash: cached.file_hash,
        bpm: bpm.unwrap_or(0.0),
        key: key.unwrap_or_default(),
        camelot: cached.camelot.unwrap_or_default(),
        beat_grid,
        chords,
        analyzer_version: cached.analyzer_version,
    }))
}

#[tauri::command]
pub async fn detect_track_chords(
    path: String,
    track_id: Option<i64>,
    force_recompute: Option<bool>,
    state: State<'_, AppState>,
) -> Result<TrackChordsData, CommandError> {
    if let Some(id) = track_id.filter(|_| force_recompute != Some(true))
        && let Ok(Some(stored)) = stored_chords(&state.db, id).await
    {
        return Ok(stored);
    }
    let id = track_id.unwrap_or(0);
    let analysis = move |path: &str| analyze_track_chords_and_grid(path, id);
    let found = analyse(&state, &path, "Chord analysis error", analysis).await?;
    if let Some(track_id) = track_id
        && let (Ok(beat_grid), Ok(chords)) = (
            serde_json::to_string(&found.beat_grid),
            serde_json::to_string(&found.chords),
        )
    {
        let chords = NewTrackChords {
            track_id,
            file_hash: &found.file_hash,
            analyzer_version: &found.analyzer_version,
            beat_grid_json: &beat_grid,
            chords_json: &chords,
            bpm: Some(found.bpm),
            musical_key: Some(&found.key),
            camelot: Some(&found.camelot),
        };
        let _ = state.db.save_track_chords(&chords).await;
    }
    Ok(found)
}

#[tauri::command]
pub async fn get_cached_chords(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<Option<TrackChordsData>, CommandError> {
    stored_chords(&state.db, track_id).await
}

#[tauri::command]
pub async fn save_chord_overrides(
    track_id: i64,
    overrides_json: String,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    Ok(state
        .db
        .save_chord_overrides(track_id, &overrides_json)
        .await?)
}

#[tauri::command]
pub async fn export_chords_file(
    track_id: i64,
    format: String,
    title: String,
    artist: String,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    let chords_data = stored_chords(&state.db, track_id)
        .await?
        .ok_or_else(|| CommandError::not_found("No analysed chords for this track"))?;

    match format.to_lowercase().as_str() {
        "chordpro" | "cho" => Ok(export_chords_to_chordpro(&chords_data, &title, &artist)),
        "json" => export_chords_to_json(&chords_data).map_err(CommandError::from),
        _ => Ok(export_chords_to_text(&chords_data)),
    }
}

/// Default MIDI tempo when neither the analysis nor the track tags know it.
const DEFAULT_MIDI_BPM: f64 = 120.0;

/// The stored transcription of a track, unless there is none or it is corrupted.
async fn stored_transcription(
    db: &Database,
    track_id: i64,
) -> Result<Option<TrackTranscriptionData>, CommandError> {
    let cached = db
        .get_track_transcription(track_id, TRANSCRIPTION_ANALYZER_VERSION)
        .await?;
    let Some(cached) = cached else {
        return Ok(None);
    };
    let Ok(notes) = serde_json::from_str(&cached.notes_json) else {
        return Ok(None);
    };
    let bpm = match cached.bpm {
        Some(bpm) => Some(bpm),
        None => track_bpm_and_key(db, track_id).await.0,
    };
    Ok(Some(TrackTranscriptionData {
        track_id,
        file_hash: cached.file_hash,
        notes,
        bpm: bpm.unwrap_or(DEFAULT_MIDI_BPM),
        analyzer_version: cached.analyzer_version,
    }))
}

#[tauri::command]
pub async fn detect_track_transcription(
    path: String,
    track_id: Option<i64>,
    force_recompute: bool,
    state: State<'_, AppState>,
) -> Result<TrackTranscriptionData, CommandError> {
    if let Some(id) = track_id.filter(|_| !force_recompute)
        && let Ok(Some(stored)) = stored_transcription(&state.db, id).await
    {
        return Ok(stored);
    }
    let id = track_id.unwrap_or(0);
    let analysis = move |path: &str| analyze_track_transcription(path, id);
    let found = analyse(&state, &path, "Note transcription error", analysis).await?;
    if let Some(id) = track_id
        && let Ok(notes) = serde_json::to_string(&found.notes)
    {
        let (hash, version) = (&found.file_hash, &found.analyzer_version);
        let _ = state
            .db
            .save_track_transcription(id, hash, version, &notes, Some(found.bpm))
            .await;
    }
    Ok(found)
}

#[tauri::command]
pub async fn get_cached_transcription(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<Option<TrackTranscriptionData>, CommandError> {
    stored_transcription(&state.db, track_id).await
}

/// Writes the track transcription as a `.mid` file at the given path (after validating the target).
/// Returns the path the file was actually written to.
#[tauri::command]
pub async fn export_transcription_midi(
    track_id: i64,
    export_path: String,
    state: State<'_, AppState>,
) -> Result<String, CommandError> {
    let resolved = super::paths::ensure_writable_async(export_path).await?;
    if !domain::paths::has_allowed_extension(&resolved, &["mid", "midi"]) {
        return Err(CommandError::validation(
            "A MIDI file must have the .mid or .midi extension",
        ));
    }
    let data = stored_transcription(&state.db, track_id)
        .await?
        .ok_or_else(|| CommandError::not_found("No saved transcription for this track"))?;
    let bytes = export_transcription_to_midi(&data.notes, data.bpm);
    tokio::fs::write(&resolved, bytes)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to write the MIDI file"))?;
    Ok(resolved.to_string_lossy().into_owned())
}
