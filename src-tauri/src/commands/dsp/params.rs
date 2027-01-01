//! Pitch, tempo, engine, buffer and output effects.

use super::*;

#[tauri::command]
pub async fn set_pitch(semitones: f64, state: State<'_, AppState>) -> Result<(), CommandError> {
    let semitones = semitones.clamp(-24.0, 24.0);
    state
        .try_in_order(move |state| state.engine.set_pitch_semitones(semitones))
        .await
}

#[tauri::command]
pub async fn set_tempo(tempo_ratio: f64, state: State<'_, AppState>) -> Result<(), CommandError> {
    let tempo_ratio = tempo_ratio.clamp(0.15, 4.0);
    state
        .try_in_order(move |state| state.engine.set_tempo_ratio(tempo_ratio))
        .await
}

#[tauri::command]
pub async fn set_rate(rate_ratio: f64, state: State<'_, AppState>) -> Result<(), CommandError> {
    let rate_ratio = rate_ratio.clamp(0.25, 3.0);
    state
        .try_in_order(move |state| state.engine.set_rate_ratio(rate_ratio))
        .await
}

/// Selects the engine together with its parameters.
pub(super) fn apply_dsp_params(
    engine: &AudioEngine,
    params: DspParams,
) -> Result<(), AudioEngineError> {
    engine.set_dsp_engine(params.engine)?;
    engine.set_dsp_params(params)
}

#[tauri::command]
pub async fn set_dsp_params(
    engine: Option<String>,
    pitch_semitones: Option<f64>,
    tempo_ratio: Option<f64>,
    rate_ratio: Option<f64>,
    state: State<'_, AppState>,
) -> Result<PlaybackStatusDto, CommandError> {
    state
        .try_in_order(move |state| -> Result<_, CommandError> {
            let current = state.engine.dsp_params();
            let engine = engine
                .as_deref()
                .map_or(current.engine, DspEngine::from_name);
            let caps = engine.capabilities();
            let pitch = pitch_semitones.unwrap_or_else(|| {
                current
                    .pitch_semitones
                    .clamp(caps.min_pitch_semitones, caps.max_pitch_semitones)
            });
            let tempo = tempo_ratio.unwrap_or_else(|| {
                current
                    .tempo_ratio
                    .clamp(caps.min_tempo_ratio, caps.max_tempo_ratio)
            });
            let rate = rate_ratio.unwrap_or(current.rate_ratio);

            apply_dsp_params(&state.engine, DspParams::new(engine, pitch, tempo, rate)?)?;
            Ok(snapshot_status(state))
        })
        .await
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
    state
        .try_in_order(move |state| -> Result<_, CommandError> {
            let engine = engine
                .as_deref()
                .map_or_else(|| state.engine.dsp_params().engine, DspEngine::from_name);
            let params = DspParams::new(engine, pitch_semitones, tempo_ratio, rate_ratio)?;

            apply_dsp_params(&state.engine, params)?;
            state.engine.set_equalizer_bands(&equalizer_bands)?;
            state.engine.set_equalizer_enabled(equalizer_enabled);
            Ok(snapshot_status(state))
        })
        .await
}

#[tauri::command]
pub async fn reset_dsp(state: State<'_, AppState>) -> Result<PlaybackStatusDto, CommandError> {
    state
        .try_in_order(|state| -> Result<_, CommandError> {
            let engine = state.engine.dsp_params().engine;
            state
                .engine
                .set_dsp_params(DspParams::new(engine, 0.0, 1.0, 1.0)?)?;
            Ok(snapshot_status(state))
        })
        .await
}

#[tauri::command]
pub async fn set_reverb_params(
    enabled: bool,
    room_size: f64,
    damping: f64,
    width: f64,
    level: f64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| {
            state
                .engine
                .set_reverb_params(enabled, room_size, damping, width, level);
        })
        .await
}

#[tauri::command]
pub async fn set_stereo_widener(
    active: bool,
    amount: Option<f64>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_stereo_widener(active: {active}, amount: {amount:?})");
    state
        .run_in_order(move |state| {
            state.engine.set_stereo_widener_active(active);
            if let Some(amount) = amount {
                state.engine.set_stereo_widener_amount(amount);
            }
        })
        .await
}

#[tauri::command]
pub async fn set_limiter_enabled(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_limiter_enabled({enabled})");
    state
        .run_in_order(move |state| state.engine.set_limiter_enabled(enabled))
        .await
}

/// Clears the clip indicator latch (DSP Studio clip LED).
#[tauri::command]
pub async fn reset_clip_indicator(state: State<'_, AppState>) -> Result<(), CommandError> {
    state
        .run_in_order(|state| state.engine.reset_clip_indicator())
        .await
}

#[tauri::command]
pub async fn set_crossfade_duration(
    duration_ms: u64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_crossfade_duration({duration_ms} ms)");
    state
        .run_in_order(move |state| state.engine.set_crossfade_duration_ms(duration_ms))
        .await
}

#[tauri::command]
pub async fn set_dsp_engine(
    engine: DspEngine,
    state: State<'_, AppState>,
) -> Result<PlaybackStatusDto, CommandError> {
    info!("Tauri command: set_dsp_engine({engine:?})");
    state
        .try_in_order(move |state| {
            state.engine.set_dsp_engine(engine)?;
            Ok::<_, CommandError>(snapshot_status(state))
        })
        .await
}

#[tauri::command]
pub async fn set_audio_buffer_duration_ms(
    buffer_ms: u64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_audio_buffer_duration_ms({buffer_ms} ms)");
    state
        .try_blocking(move |state| state.engine.set_audio_buffer_duration_ms(buffer_ms))
        .await?;
    let value = buffer_ms.to_string();
    Ok(state.db.set_app_setting("audio_buffer_ms", &value).await?)
}

#[tauri::command]
pub async fn get_audio_buffer_duration_ms(state: State<'_, AppState>) -> Result<u64, CommandError> {
    state
        .run_in_order(|state| state.engine.audio_buffer_duration_ms())
        .await
}

#[tauri::command]
pub async fn set_dsp_block_size(
    block_size: usize,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_dsp_block_size({block_size} frames)");
    state
        .try_blocking(move |state| state.engine.set_dsp_block_size(block_size))
        .await?;
    let value = block_size.to_string();
    Ok(state.db.set_app_setting("dsp_block_size", &value).await?)
}

#[tauri::command]
pub async fn get_dsp_block_size(state: State<'_, AppState>) -> Result<usize, CommandError> {
    state
        .run_in_order(|state| state.engine.dsp_block_size())
        .await
}

#[tauri::command]
pub async fn set_crossfeed_config(
    config: CrossfeedConfig,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_crossfeed_config({config:?})");
    state
        .try_in_order(move |state| state.engine.set_crossfeed(config))
        .await
}

#[tauri::command]
pub async fn set_silence_trimming_config(
    config: SilenceTrimmingConfig,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_silence_trimming_config({config:?})");
    state
        .try_in_order(move |state| state.engine.set_silence_trimming(config))
        .await
}

/// Sets Bass Boost (dB, 0 = off). It is a dedicated engine stage and never touches EQ state.
#[tauri::command]
pub async fn set_bass_boost(boost_db: f64, state: State<'_, AppState>) -> Result<(), CommandError> {
    info!("Tauri command: set_bass_boost({boost_db})");
    state
        .run_in_order(move |state| state.engine.set_bass_boost(boost_db))
        .await
}
