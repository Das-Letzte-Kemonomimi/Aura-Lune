use super::error::CommandError;
use crate::AppState;
use audio_engine::DeviceManager;
use domain::device::{AudioCard, AudioSink};
use serde::Serialize;
use tauri::State;

/// Setting holding the chosen output device; empty means "follow the system default".
pub const AUDIO_OUTPUT_SETTING: &str = "audio_output_device";

/// The output devices and which of them Aura-Lune uses.
#[derive(Debug, Clone, Serialize)]
pub struct AudioOutputsDto {
    pub outputs: Vec<AudioSink>,
    pub system_default: Option<String>,
    /// The user's choice; `None` follows the system default.
    pub selected: Option<String>,
    /// The device the stream is on right now; `None` while nothing is playing.
    pub active: Option<String>,
    /// False when the audio backend cannot be pointed at a particular device.
    pub can_select: bool,
}

/// Lists the output devices playback can be sent to.
#[tauri::command]
pub async fn list_audio_outputs(
    state: State<'_, AppState>,
) -> Result<AudioOutputsDto, CommandError> {
    state
        .try_blocking(|state| {
            let engine = &state.engine;
            Ok::<_, CommandError>(AudioOutputsDto {
                outputs: DeviceManager::list_sinks()?,
                system_default: DeviceManager::default_sink(),
                selected: engine.preferred_output_device(),
                active: engine.active_output_device(),
                can_select: engine.supports_output_selection(),
            })
        })
        .await
}

/// Plays Aura-Lune through the given device (`None` = system default) and remembers the choice.
/// The system's own default device is not changed.
#[tauri::command]
pub async fn set_audio_output(
    device: Option<String>,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let choice = device.clone();
    state
        .try_blocking(move |state| {
            // Only devices the sound server lists are accepted from the UI.
            if let Some(name) = &choice
                && !DeviceManager::sink_exists(name)
            {
                return Err(CommandError::validation(format!(
                    "Unknown output device: {name}"
                )));
            }
            Ok(state.engine.set_output_device(choice)?)
        })
        .await?;
    state
        .db
        .set_app_setting(AUDIO_OUTPUT_SETTING, device.as_deref().unwrap_or_default())
        .await?;
    // The new device's sound loads at once, not at the watcher's next look.
    if let Err(e) = crate::setup::sound_profiles::follow_current_output(&state, &app).await {
        tracing::warn!("Failed to load the sound of the new output device: {e}");
    }
    Ok(())
}

/// Lists all audio cards and endpoints detected on the host system via PipeWire / ALSA.
#[tauri::command]
pub async fn list_devices() -> Result<Vec<AudioCard>, CommandError> {
    Ok(tokio::task::spawn_blocking(DeviceManager::list_cards).await??)
}

/// Enables Pro Audio mode on the given audio card.
#[tauri::command]
pub async fn enable_pro_audio(card_name: String) -> Result<(), CommandError> {
    let enable = move || DeviceManager::enable_pro_audio(&card_name);
    Ok(tokio::task::spawn_blocking(enable).await??)
}

/// Disables Pro Audio mode and restores previous profile.
#[tauri::command]
pub async fn disable_pro_audio(card_name: String) -> Result<String, CommandError> {
    let disable = move || DeviceManager::disable_pro_audio(&card_name);
    Ok(tokio::task::spawn_blocking(disable).await??)
}

#[tauri::command]
pub async fn set_card_profile(card_name: String, profile: String) -> Result<(), CommandError> {
    let set = move || DeviceManager::set_card_profile(&card_name, &profile);
    Ok(tokio::task::spawn_blocking(set).await??)
}
