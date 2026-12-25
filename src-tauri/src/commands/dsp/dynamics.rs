//! Compressor and limiter settings.

use super::*;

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
pub fn get_dynamics_presets() -> Result<Vec<DynamicsPreset>, CommandError> {
    Ok(DynamicsPreset::default_presets())
}
