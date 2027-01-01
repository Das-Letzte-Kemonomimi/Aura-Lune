//! Graphic and parametric equalizer.

use super::*;

#[tauri::command]
pub async fn set_equalizer_band(
    band: usize,
    gain_db: f64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    if band >= 10 {
        return Err(CommandError::validation(format!(
            "Band number {band} is invalid (allowed 0-9)"
        )));
    }
    state
        .try_in_order(move |state| state.engine.set_equalizer_band(band, gain_db))
        .await
}

#[tauri::command]
pub async fn set_equalizer_enabled(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| state.engine.set_equalizer_enabled(enabled))
        .await
}

#[tauri::command]
pub async fn set_equalizer_params(
    enabled: bool,
    bands: Option<Vec<f64>>,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let bands = bands.and_then(|bands| <[f64; 10]>::try_from(bands).ok());
    state
        .try_in_order(move |state| {
            state.engine.set_equalizer_enabled(enabled);
            bands.map_or(Ok(()), |bands| state.engine.set_equalizer_bands(&bands))
        })
        .await
}

#[tauri::command]
pub async fn set_equalizer_preamp(
    preamp_db: f64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| state.engine.set_equalizer_preamp(preamp_db))
        .await
}

#[tauri::command]
pub async fn set_preamp(preamp_db: f64, state: State<'_, AppState>) -> Result<(), CommandError> {
    state
        .run_in_order(move |state| state.engine.set_user_preamp(preamp_db))
        .await
}

#[tauri::command]
pub async fn apply_auto_eq_profile(
    profile_name: String,
    bands: [f64; 10],
    preamp_db: f64,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Applying AutoEQ profile '{profile_name}' with preamp {preamp_db} dB");
    state
        .try_in_order(move |state| {
            let bands = bands.map(domain::EqualizerState::clamp_gain);
            // One engine call, so the output never has the new bands with the previous preamp.
            state.engine.apply_auto_eq_profile(&bands, preamp_db)?;
            state.sound_profiles.note_auto_eq(&profile_name, bands);
            Ok::<_, CommandError>(())
        })
        .await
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
        .run_in_order(|state| state.engine.get_parametric_eq_state())
        .await
}

#[tauri::command]
pub async fn set_parametric_eq_state(
    eq_state: ParametricEqState,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    state
        .try_in_order(move |state| state.engine.set_parametric_eq_state(&eq_state))
        .await
}

#[tauri::command]
pub fn get_parametric_eq_presets() -> Result<Vec<ParametricEqPreset>, CommandError> {
    Ok(ParametricEqPreset::default_presets())
}

#[tauri::command]
pub fn parse_equalizer_apo_config(text: String) -> Result<ParametricEqState, CommandError> {
    Ok(ParametricEqState::parse_equalizer_apo(&text)?)
}
