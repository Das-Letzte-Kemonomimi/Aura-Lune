//! Saved DSP presets.

use super::params::apply_dsp_params;
use super::*;

#[tauri::command]
pub async fn save_dsp_preset(
    name: String,
    state: State<'_, AppState>,
) -> Result<i64, CommandError> {
    // In turn: a preset saved right after moving a slider must hold the new value.
    let dsp = state
        .run_in_order(|state| state.engine.dsp_params())
        .await?;
    let saved = state.db.save_dsp_preset(
        &name,
        dsp.engine.as_str(),
        dsp.pitch_semitones,
        dsp.tempo_ratio,
        dsp.rate_ratio,
    );
    Ok(saved.await?)
}

#[tauri::command]
pub async fn list_dsp_presets(
    state: State<'_, AppState>,
) -> Result<Vec<DspPresetRecord>, CommandError> {
    Ok(state.db.list_dsp_presets().await?)
}

#[tauri::command]
pub async fn load_dsp_preset(
    preset: DspPresetRecord,
    state: State<'_, AppState>,
) -> Result<PlaybackStatusDto, CommandError> {
    let params = DspParams::new(
        DspEngine::from_name(&preset.engine),
        preset.pitch_semitones,
        preset.tempo_ratio,
        preset.rate_ratio,
    )?;
    state
        .try_in_order(move |state| {
            apply_dsp_params(&state.engine, params)?;
            Ok::<_, CommandError>(snapshot_status(state))
        })
        .await
}
