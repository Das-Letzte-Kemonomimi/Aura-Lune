use super::error::CommandError;
use crate::commands::playback::{snapshot_status, PlaybackStatusDto};
use crate::AppState;
use audio_engine::{
    analyze_track_replaygain, write_replaygain_tags_to_file, ReplayGainAnalysisResult,
};
use domain::crossfeed::CrossfeedConfig;
use domain::equalizer::EqualizerPreset;
use domain::replaygain::ReplayGainConfig;
use domain::silence::SilenceTrimmingConfig;
use domain::{DynamicsPreset, DynamicsState, ParametricEqPreset, ParametricEqState};
use dsp_api::{DspEngine, DspParams};
use serde::{Deserialize, Serialize};
use storage::DspPresetRecord;
use tauri::State;
use tracing::{info, warn};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReplayGainScanSummaryDto {
    pub total_tracks: usize,
    pub scanned: usize,
    pub errors: usize,
}

fn set_equalizer_bands_inner(state: &AppState, bands: &[f64; 10]) -> Result<(), CommandError> {
    // The engine clamps to the same range; doing it here too keeps one source of truth for what a
    // band may hold.
    state
        .engine
        .set_equalizer_bands(&bands.map(domain::EqualizerState::clamp_gain))
        .map_err(CommandError::from)
}

fn set_equalizer_preamp_inner(state: &AppState, preamp_db: f64) {
    state.engine.set_equalizer_preamp(preamp_db);
}

// ----------------------------------------------------------------------------
// Tauri Command Handlers
// ----------------------------------------------------------------------------

#[tauri::command]
pub async fn set_pitch(semitones: f64, state: State<'_, AppState>) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        let clamped = semitones.clamp(-24.0, 24.0);
        state
            .engine
            .set_pitch_semitones(clamped)
            .map_err(CommandError::from)
    })
    .await?
}

#[tauri::command]
pub async fn set_tempo(
    tempo_ratio: Option<f64>,
    ratio: Option<f64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        let r = tempo_ratio.or(ratio).unwrap_or(1.0).clamp(0.15, 4.0);
        state.engine.set_tempo_ratio(r).map_err(CommandError::from)
    })
    .await?
}

#[tauri::command]
pub async fn set_rate(
    rate_ratio: Option<f64>,
    rate: Option<f64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        let r = rate_ratio.or(rate).unwrap_or(1.0).clamp(0.25, 3.0);
        state.engine.set_rate_ratio(r).map_err(CommandError::from)
    })
    .await?
}

#[tauri::command]
pub async fn set_dsp_params(
    engine: Option<String>,
    pitch_semitones: Option<f64>,
    tempo_ratio: Option<f64>,
    rate_ratio: Option<f64>,
    state: State<'_, AppState>,
) -> Result<PlaybackStatusDto, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<PlaybackStatusDto, CommandError> {
        let current = state.engine.dsp_params();
        let target_engine = if let Some(ref eng_str) = engine {
            DspEngine::from_name(eng_str)
        } else {
            current.engine
        };

        let caps = target_engine.capabilities();
        let target_pitch = pitch_semitones.unwrap_or_else(|| {
            current
                .pitch_semitones
                .clamp(caps.min_pitch_semitones, caps.max_pitch_semitones)
        });
        let target_tempo = tempo_ratio.unwrap_or_else(|| {
            current
                .tempo_ratio
                .clamp(caps.min_tempo_ratio, caps.max_tempo_ratio)
        });
        let target_rate = rate_ratio.unwrap_or(current.rate_ratio);

        let params = DspParams::new(target_engine, target_pitch, target_tempo, target_rate)?;

        state.engine.set_dsp_engine(target_engine)?;
        state.engine.set_dsp_params(params)?;

        Ok(snapshot_status(&state))
    })
    .await?
}

/// Applies a whole DSP profile (engine, tempo, pitch, rate and graphic EQ) in one IPC round trip and
/// returns the resulting status. Used by the one-click vibe presets (Nightcore, Slowed, ...).
#[tauri::command]
pub async fn apply_dsp_profile(
    engine: Option<String>,
    tempo_ratio: f64,
    pitch_semitones: f64,
    rate_ratio: f64,
    equalizer_bands: [f64; 10],
    equalizer_enabled: bool,
    state: State<'_, AppState>,
) -> Result<PlaybackStatusDto, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<PlaybackStatusDto, CommandError> {
        let current = state.engine.dsp_params();
        let target_engine = engine
            .as_deref()
            .map(DspEngine::from_name)
            .unwrap_or(current.engine);
        let params = DspParams::new(target_engine, pitch_semitones, tempo_ratio, rate_ratio)?;

        state.engine.set_dsp_engine(target_engine)?;
        state.engine.set_dsp_params(params)?;
        set_equalizer_bands_inner(&state, &equalizer_bands)?;
        state.engine.set_equalizer_enabled(equalizer_enabled);

        Ok(snapshot_status(&state))
    })
    .await?
}

#[tauri::command]
pub async fn reset_dsp(state: State<'_, AppState>) -> Result<PlaybackStatusDto, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<PlaybackStatusDto, CommandError> {
        let current = state.engine.dsp_params();
        let reset_params = DspParams::new(current.engine, 0.0, 1.0, 1.0)?;
        state.engine.set_dsp_params(reset_params)?;
        Ok(snapshot_status(&state))
    })
    .await?
}

#[tauri::command]
pub async fn set_reverb_params(
    enabled: bool,
    room_size: Option<f64>,
    damping: Option<f64>,
    width: Option<f64>,
    level: Option<f64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let state = state.inner().clone();
    let r_size = room_size.unwrap_or(0.5);
    let damp = damping.unwrap_or(0.2);
    let w = width.unwrap_or(1.0);
    let lev = level.unwrap_or(0.4);
    tokio::task::spawn_blocking(move || {
        state
            .engine
            .set_reverb_params(enabled, r_size, damp, w, lev);
    })
    .await?;
    Ok(())
}

#[tauri::command]
pub async fn set_stereo_widener(
    active: bool,
    amount: Option<f64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            info!(
                "Tauri command: set_stereo_widener(active: {}, amount: {:?})",
                active, amount
            );
            state.engine.set_stereo_widener_active(active);
            if let Some(amt) = amount {
                state.engine.set_stereo_widener_amount(amt);
            }
            Ok(())
        })
        .await?
}

#[tauri::command]
pub async fn set_limiter_enabled(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            info!("Tauri command: set_limiter_enabled({})", enabled);
            state.engine.set_limiter_enabled(enabled);
            Ok(())
        })
        .await?
}

/// Clears the clip indicator latch (DSP Studio clip LED).
#[tauri::command]
pub async fn reset_clip_indicator(state: State<'_, AppState>) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            state.engine.reset_clip_indicator();
            Ok(())
        })
        .await?
}

#[tauri::command]
pub async fn set_crossfade_duration(
    duration_ms: u64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            info!("Tauri command: set_crossfade_duration({} ms)", duration_ms);
            state.engine.set_crossfade_duration_ms(duration_ms);
            Ok(())
        })
        .await?
}

#[tauri::command]
pub async fn set_dsp_engine(
    engine: DspEngine,
    state: State<'_, AppState>,
) -> Result<PlaybackStatusDto, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<PlaybackStatusDto, CommandError> {
        info!("Tauri command: set_dsp_engine({:?})", engine);
        state.engine.set_dsp_engine(engine)?;
        Ok(snapshot_status(&state))
    })
    .await?
}

#[tauri::command]
pub async fn set_audio_buffer_duration_ms(
    buffer_ms: u64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!(
        "Tauri command: set_audio_buffer_duration_ms({} ms)",
        buffer_ms
    );
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || engine.set_audio_buffer_duration_ms(buffer_ms)).await??;
    state
        .db
        .set_app_setting("audio_buffer_ms", &buffer_ms.to_string())
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn get_audio_buffer_duration_ms(state: State<'_, AppState>) -> Result<u64, CommandError> {
    state
        .run_in_order(move |state| -> Result<u64, CommandError> {
            Ok(state.engine.audio_buffer_duration_ms())
        })
        .await?
}

#[tauri::command]
pub async fn set_dsp_block_size(
    block_size: usize,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        info!("Tauri command: set_dsp_block_size({} frames)", block_size);
        engine.set_dsp_block_size(block_size)?;
        Ok(())
    })
    .await??;
    state
        .db
        .set_app_setting("dsp_block_size", &block_size.to_string())
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn get_dsp_block_size(state: State<'_, AppState>) -> Result<usize, CommandError> {
    state
        .run_in_order(move |state| -> Result<usize, CommandError> {
            Ok(state.engine.dsp_block_size())
        })
        .await?
}

#[tauri::command]
pub async fn save_dsp_preset(
    name: String,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    let dsp = state.engine.dsp_params();
    let engine_str = dsp.engine.as_str();

    state
        .db
        .save_dsp_preset(
            &name,
            engine_str,
            dsp.pitch_semitones,
            dsp.tempo_ratio,
            dsp.rate_ratio,
        )
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn list_dsp_presets(
    state: State<'_, AppState>,
) -> Result<Vec<DspPresetRecord>, CommandError> {
    state
        .db
        .list_dsp_presets()
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn load_dsp_preset(
    preset: DspPresetRecord,
    state: State<'_, AppState>,
) -> Result<PlaybackStatusDto, CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<PlaybackStatusDto, CommandError> {
        let engine = DspEngine::from_name(&preset.engine);

        let params = DspParams::new(
            engine,
            preset.pitch_semitones,
            preset.tempo_ratio,
            preset.rate_ratio,
        )?;

        state.engine.set_dsp_params(params)?;
        Ok(snapshot_status(&state))
    })
    .await?
}

#[tauri::command]
pub async fn set_equalizer_band(
    band: usize,
    gain_db: f64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            if band >= 10 {
                return Err(CommandError::validation(format!(
                    "Band number {band} is invalid (allowed 0-9)"
                )));
            }
            state
                .engine
                .set_equalizer_band(band, domain::EqualizerState::clamp_gain(gain_db))
                .map_err(CommandError::from)
        })
        .await?
}

#[tauri::command]
pub async fn set_equalizer_bands(
    bands: [f64; 10],
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            set_equalizer_bands_inner(state, &bands)
        })
        .await?
}

#[tauri::command]
pub async fn set_equalizer_enabled(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            state.engine.set_equalizer_enabled(enabled);
            Ok(())
        })
        .await?
}

#[tauri::command]
pub async fn set_equalizer_params(
    enabled: bool,
    bands: Option<Vec<f64>>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            state.engine.set_equalizer_enabled(enabled);
            if let Some(b) = bands {
                if b.len() == 10 {
                    let mut arr = [0.0; 10];
                    arr.copy_from_slice(&b);
                    set_equalizer_bands_inner(state, &arr)?;
                }
            }
            Ok(())
        })
        .await?
}

#[tauri::command]
pub async fn set_equalizer_preamp(
    preamp_db: f64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            set_equalizer_preamp_inner(state, preamp_db);
            Ok(())
        })
        .await?
}

#[tauri::command]
pub async fn set_preamp(preamp_db: f64, state: State<'_, AppState>) -> Result<(), CommandError> {
    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || -> Result<(), CommandError> {
        let clamped = preamp_db.clamp(
            domain::equalizer::USER_PREAMP_MIN_DB,
            domain::equalizer::USER_PREAMP_MAX_DB,
        );
        state.engine.set_user_preamp(clamped);
        Ok(())
    })
    .await?
}

#[tauri::command]
pub async fn apply_auto_eq_profile(
    profile_name: String,
    bands: [f64; 10],
    preamp_db: f64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            info!(
                "Applying AutoEQ profile '{}' with preamp {} dB",
                profile_name, preamp_db
            );
            let bands = bands.map(domain::EqualizerState::clamp_gain);
            // One engine call, so the output never has the new bands with the previous preamp.
            state.engine.apply_auto_eq_profile(&bands, preamp_db)?;
            state.sound_profiles.note_auto_eq(&profile_name, bands);
            Ok(())
        })
        .await?
}

#[tauri::command]
pub fn get_equalizer_presets() -> Vec<EqualizerPreset> {
    EqualizerPreset::default_presets()
}

#[tauri::command]
pub async fn get_parametric_eq_state(
    state: State<'_, AppState>,
) -> Result<ParametricEqState, CommandError> {
    state
        .run_in_order(move |state| state.engine.get_parametric_eq_state())
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn set_parametric_eq_state(
    eq_state: ParametricEqState,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            state
                .engine
                .set_parametric_eq_state(&eq_state)
                .map_err(CommandError::from)
        })
        .await?
}

#[tauri::command]
pub fn get_parametric_eq_presets() -> Vec<ParametricEqPreset> {
    ParametricEqPreset::default_presets()
}

#[tauri::command]
pub fn parse_equalizer_apo_config(text: String) -> Result<ParametricEqState, CommandError> {
    ParametricEqState::parse_equalizer_apo(&text).map_err(CommandError::from)
}

#[tauri::command]
pub async fn get_dynamics_state(state: State<'_, AppState>) -> Result<DynamicsState, CommandError> {
    state
        .run_in_order(move |state| state.engine.get_dynamics_state())
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn set_dynamics_state(
    dynamics_state: DynamicsState,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            info!(
                "Tauri command: set_dynamics_state(comp={}, sat={}, lim={})",
                dynamics_state.compressor.enabled,
                dynamics_state.saturator.enabled,
                dynamics_state.limiter.enabled
            );
            state
                .engine
                .set_dynamics_state(&dynamics_state)
                .map_err(CommandError::from)
        })
        .await?
}

#[tauri::command]
pub fn get_dynamics_presets() -> Vec<DynamicsPreset> {
    DynamicsPreset::default_presets()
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

#[tauri::command]
pub async fn set_crossfeed_config(
    config: CrossfeedConfig,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            info!("Tauri command: set_crossfeed_config({:?})", config);
            state
                .engine
                .set_crossfeed(config)
                .map_err(CommandError::from)
        })
        .await?
}

#[tauri::command]
pub async fn set_silence_trimming_config(
    config: SilenceTrimmingConfig,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            info!("Tauri command: set_silence_trimming_config({:?})", config);
            state
                .engine
                .set_silence_trimming(config)
                .map_err(CommandError::from)
        })
        .await?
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
        let written =
            tokio::task::spawn_blocking(move || write_replaygain_tags_to_file(&path, gain, peak))
                .await?;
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
        let analyzed = tokio::task::spawn_blocking(move || {
            let res = analyze_track_replaygain(&path)?;
            if write_tags {
                if let Err(err) =
                    write_replaygain_tags_to_file(&path, res.track_gain_db, res.track_peak)
                {
                    warn!("Failed to write ReplayGain tags for {}: {}", path, err);
                }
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

/// Sets Bass Boost (dB, 0 = off). It is a dedicated engine stage and never touches EQ state.
#[tauri::command]
pub async fn set_bass_boost(boost_db: f64, state: State<'_, AppState>) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
            info!("Tauri command: set_bass_boost({})", boost_db);
            state.engine.set_bass_boost(boost_db);
            Ok(())
        })
        .await?
}
