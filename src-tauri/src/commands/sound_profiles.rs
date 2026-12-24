//! Commands for per-device sound profiles (logic in `setup::sound_profiles`).

use super::error::CommandError;
use crate::AppState;
use crate::setup::sound_profiles::AppliedSoundProfile;
use audio_engine::{AudioEngine, DeviceManager};
use serde::Serialize;
use tauri::State;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SoundProfileDeviceDto {
    pub device: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SoundProfilesDto {
    /// The device the sound goes to; `None` when the sound server does not say.
    pub current: Option<SoundProfileDeviceDto>,
    /// The devices with their own sound, plugged in or not.
    pub saved: Vec<SoundProfileDeviceDto>,
}

/// Where the sound goes: the stream's device while there is one, else the chosen device if it is
/// plugged in, else the system default. Runs `pactl`, so call it off the async threads.
pub fn current_output_device(engine: &AudioEngine) -> Option<String> {
    engine
        .active_output_device()
        .or_else(|| {
            engine
                .preferred_output_device()
                .filter(|name| DeviceManager::sink_exists(name))
        })
        .or_else(DeviceManager::default_sink)
}

/// The current device with its human name.
async fn current_device(state: &AppState) -> Result<Option<SoundProfileDeviceDto>, CommandError> {
    let engine = state.engine.clone();
    let current = tokio::task::spawn_blocking(move || {
        let device = current_output_device(&engine)?;
        let label = DeviceManager::list_sinks()
            .ok()
            .and_then(|sinks| sinks.into_iter().find(|s| s.name == device))
            .map(|s| s.label)
            .unwrap_or_else(|| device.clone());
        Some(SoundProfileDeviceDto { device, label })
    })
    .await?;
    Ok(current)
}

async fn overview(
    state: &AppState,
    current: Option<SoundProfileDeviceDto>,
) -> Result<SoundProfilesDto, CommandError> {
    Ok(SoundProfilesDto {
        current,
        saved: state
            .db
            .list_device_sound_profiles()
            .await?
            .into_iter()
            .map(|(device, label)| SoundProfileDeviceDto { device, label })
            .collect(),
    })
}

/// Called once the UI has restored its sound settings: from now on each device's sound follows it.
/// Returns the sound that was loaded for the current device, if any.
#[tauri::command]
pub async fn start_sound_profiles(
    state: State<'_, AppState>,
) -> Result<Option<AppliedSoundProfile>, CommandError> {
    state.sound_profiles.enable();
    match current_device(&state).await? {
        Some(current) => state.sound_profiles.follow(&current.device).await,
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn get_sound_profiles(
    state: State<'_, AppState>,
) -> Result<SoundProfilesDto, CommandError> {
    let current = current_device(&state).await?;
    overview(&state, current).await
}

/// Gives the current output device its own sound, starting from what is playing now.
#[tauri::command]
pub async fn remember_sound_profile(
    state: State<'_, AppState>,
) -> Result<SoundProfilesDto, CommandError> {
    let current = current_device(&state)
        .await?
        .ok_or_else(|| CommandError::not_found("No output device was found"))?;
    state
        .sound_profiles
        .remember(&current.device, &current.label)
        .await?;
    overview(&state, Some(current)).await
}

#[tauri::command]
pub async fn forget_sound_profile(
    device: String,
    state: State<'_, AppState>,
) -> Result<SoundProfilesDto, CommandError> {
    state.sound_profiles.forget(&device).await?;
    let current = current_device(&state).await?;
    overview(&state, current).await
}
