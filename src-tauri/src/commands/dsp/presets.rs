//! Saved DSP presets.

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
