//! Graphic and parametric equalizer.

use super::*;

pub(super) fn set_equalizer_bands_inner(
    state: &AppState,
    bands: &[f64; 10],
) -> Result<(), CommandError> {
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
            if let Some(b) = bands
                && b.len() == 10
            {
                let mut arr = [0.0; 10];
                arr.copy_from_slice(&b);
                set_equalizer_bands_inner(state, &arr)?;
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
    state
        .run_in_order(move |state| -> Result<(), CommandError> {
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
pub fn get_equalizer_presets() -> Result<Vec<EqualizerPreset>, CommandError> {
    Ok(EqualizerPreset::default_presets())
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
pub fn get_parametric_eq_presets() -> Result<Vec<ParametricEqPreset>, CommandError> {
    Ok(ParametricEqPreset::default_presets())
}

#[tauri::command]
pub fn parse_equalizer_apo_config(text: String) -> Result<ParametricEqState, CommandError> {
    ParametricEqState::parse_equalizer_apo(&text).map_err(CommandError::from)
}
