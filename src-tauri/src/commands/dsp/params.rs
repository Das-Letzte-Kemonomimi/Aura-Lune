//! Pitch, tempo, engine, buffer and output effects.

use super::*;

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
