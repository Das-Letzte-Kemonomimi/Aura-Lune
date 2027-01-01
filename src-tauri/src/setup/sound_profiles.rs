//! Per-device sound profiles: keeps the engine's sound in step with the output device.
//!
//! A device the user opted in has its own sound; all other devices share one. A watcher follows
//! where the audio goes and, while a profile is loaded, saves changes back into it, so the DSP
//! commands need no knowledge of profiles.

use crate::AppState;
use crate::commands::error::CommandError;
use crate::commands::sound_profiles::current_output_device;
use audio_engine::AudioEngine;
use audio_engine::sync::LockExt;
use domain::replaygain::ReplayGainMode;
use domain::{PlaybackState, ProfileSwitch, SoundProfile, plan_switch};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use storage::{Database, DeviceSoundProfile};
use tauri::{AppHandle, Emitter, Manager};

/// The sound shared by devices without a profile, set aside while a profile is loaded.
pub const SHARED_SOUND_SETTING: &str = "sound_profile_shared";
/// The device whose profile is loaded; empty when the shared sound is.
pub const LOADED_DEVICE_SETTING: &str = "sound_profile_device";
/// Tells the UI that another sound was loaded.
pub const SOUND_PROFILE_EVENT: &str = "auralune://sound-profile-applied";

/// How often the output device is looked up while something plays.
const WATCH_INTERVAL: Duration = Duration::from_secs(2);
/// While nothing plays, only every n-th of those looks is made.
const IDLE_WATCH_TICKS: u32 = 5;

/// A sound that was just loaded into the engine.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AppliedSoundProfile {
    /// The device it belongs to; `None` for the shared sound.
    pub device_label: Option<String>,
    pub profile: SoundProfile,
}

/// What the last switch left behind, so a look that finds nothing new needs no database.
#[derive(Default)]
struct FollowState {
    /// Whether the engine has the sound of the loaded profile, so changes may be saved into it:
    /// not before the first load of a run, nor after a failed one.
    in_step: bool,
    /// Whether any device has a profile; `None` until it was looked up.
    any_saved: Option<bool>,
    /// The device and engine sound of the last look, already loaded and saved.
    last_seen: Option<(String, SoundProfile)>,
}

pub struct SoundProfiles {
    engine: Arc<AudioEngine>,
    db: Arc<Database>,
    /// Set once the UI has restored its own sound settings. Before that nothing is loaded or
    /// saved, so those restores cannot overwrite a profile.
    enabled: AtomicBool,
    /// Serialises switches.
    following: tokio::sync::Mutex<FollowState>,
    /// The AutoEQ profile applied last: its name and bands.
    auto_eq: Mutex<Option<(String, [f64; 10])>>,
}

impl SoundProfiles {
    pub fn new(engine: Arc<AudioEngine>, db: Arc<Database>) -> Self {
        Self {
            engine,
            db,
            enabled: AtomicBool::new(false),
            following: tokio::sync::Mutex::default(),
            auto_eq: Mutex::new(None),
        }
    }

    /// Lets profiles be loaded and saved from now on.
    pub fn enable(&self) {
        self.enabled.store(true, Ordering::SeqCst);
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::SeqCst)
    }

    fn auto_eq(&self) -> MutexGuard<'_, Option<(String, [f64; 10])>> {
        self.auto_eq.lock_safe()
    }

    /// Records which AutoEQ profile filled the graphic equalizer, so a profile can name it.
    pub fn note_auto_eq(&self, name: &str, bands: [f64; 10]) {
        *self.auto_eq() = Some((name.to_string(), bands));
    }

    /// Whether any device has its own sound. Reads the database only the first time.
    pub async fn any_saved(&self) -> Result<bool, CommandError> {
        let mut following = self.following.lock().await;
        if let Some(any) = following.any_saved {
            return Ok(any);
        }
        let any = !self.db.list_device_sound_profiles().await?.is_empty();
        following.any_saved = Some(any);
        Ok(any)
    }

    /// Sound goes to `device` now: loads that device's sound if it differs from the loaded one,
    /// and otherwise saves any change into the loaded profile. Returns what was loaded.
    pub async fn follow(&self, device: &str) -> Result<Option<AppliedSoundProfile>, CommandError> {
        if !self.is_enabled() {
            return Ok(None);
        }
        let mut following = self.following.lock().await;
        let in_step = following.in_step;
        if in_step
            && let Some((last_device, last_sound)) = &following.last_seen
            && last_device == device
            && *last_sound == self.capture().await?
        {
            return Ok(None);
        }
        let loaded = self.loaded_profile().await?;
        let target = self.db.get_device_sound_profile(device).await?;
        let switch = plan_switch(
            loaded.as_ref().map(|p| p.device.as_str()),
            target.as_ref().map(|p| p.device.as_str()),
        );

        // The first load of a run never saves the loaded profile: the graphic equalizer is not
        // restored across restarts, so the engine does not hold that device's sound yet.
        let seen = if in_step {
            let sound = self.capture().await?;
            if let Some(loaded) = &loaded {
                self.save_changes(loaded, &sound).await?;
            }
            Some(sound)
        } else {
            None
        };
        // A load that fails can leave a mix of two sounds: nothing is saved until one succeeds.
        following.in_step = false;
        following.last_seen = None;
        let applied = match (switch, target) {
            (ProfileSwitch::Enter, Some(target)) => {
                self.set_shared(&self.capture().await?).await?;
                Some(self.load_profile(target).await?)
            }
            (ProfileSwitch::Swap, Some(target)) => Some(self.load_profile(target).await?),
            (ProfileSwitch::Keep, Some(target)) if !in_step => {
                Some(self.load_profile(target).await?)
            }
            (ProfileSwitch::Leave, _) => self.load_shared().await?,
            _ => None,
        };
        following.in_step = true;
        // A sound changed since the look above is newer than what was saved: look again next time.
        if applied.is_none() {
            following.last_seen = seen.map(|sound| (device.to_string(), sound));
        }
        Ok(applied)
    }

    /// Starts remembering the current sound for `device`, the one in use.
    pub async fn remember(&self, device: &str, label: &str) -> Result<(), CommandError> {
        let mut following = self.following.lock().await;
        let profile = self.capture().await?;
        if self.loaded_profile().await?.is_none() {
            self.set_shared(&profile).await?;
        }
        self.db
            .save_device_sound_profile(&DeviceSoundProfile {
                device: device.to_string(),
                label: label.to_string(),
                profile,
            })
            .await?;
        self.set_loaded(device).await?;
        *following = FollowState {
            in_step: true,
            any_saved: Some(true),
            last_seen: None,
        };
        Ok(())
    }

    /// Forgets a device's sound. The sound playing now stays; it becomes the shared one.
    pub async fn forget(&self, device: &str) -> Result<(), CommandError> {
        let mut following = self.following.lock().await;
        following.any_saved = None;
        following.last_seen = None;
        let was_loaded = self
            .loaded_profile()
            .await?
            .is_some_and(|p| p.device == device);
        self.db.delete_device_sound_profile(device).await?;
        if was_loaded {
            self.set_loaded("").await?;
        }
        Ok(())
    }

    /// Saves the last changes and stops following (the app is quitting).
    pub async fn close(&self) -> Result<(), CommandError> {
        let following = self.following.lock().await;
        let enabled = self.enabled.swap(false, Ordering::SeqCst);
        if !enabled || !following.in_step {
            return Ok(());
        }
        if let Some(loaded) = self.loaded_profile().await? {
            self.save_changes(&loaded, &self.capture().await?).await?;
        }
        Ok(())
    }

    async fn loaded_profile(&self) -> Result<Option<DeviceSoundProfile>, CommandError> {
        match self.db.get_app_setting(LOADED_DEVICE_SETTING).await? {
            Some(device) if !device.is_empty() => {
                Ok(self.db.get_device_sound_profile(&device).await?)
            }
            _ => Ok(None),
        }
    }

    async fn set_loaded(&self, device: &str) -> Result<(), CommandError> {
        self.db
            .set_app_setting(LOADED_DEVICE_SETTING, device)
            .await?;
        Ok(())
    }

    async fn set_shared(&self, profile: &SoundProfile) -> Result<(), CommandError> {
        let json = serde_json::to_string(profile)
            .map_err(|e| CommandError::internal(format!("Cannot store the sound settings: {e}")))?;
        self.db.set_app_setting(SHARED_SOUND_SETTING, &json).await?;
        Ok(())
    }

    async fn capture(&self) -> Result<SoundProfile, CommandError> {
        let engine = self.engine.clone();
        let mut profile = tokio::task::spawn_blocking(move || engine.sound_profile()).await?;
        profile.auto_eq_name = self
            .auto_eq()
            .as_ref()
            .filter(|(_, bands)| *bands == profile.equalizer_bands)
            .map(|(name, _)| name.clone());
        Ok(profile)
    }

    async fn save_changes(
        &self,
        loaded: &DeviceSoundProfile,
        sound: &SoundProfile,
    ) -> Result<(), CommandError> {
        if *sound != loaded.profile {
            self.db
                .save_device_sound_profile(&DeviceSoundProfile {
                    profile: sound.clone(),
                    ..loaded.clone()
                })
                .await?;
        }
        Ok(())
    }

    async fn load_profile(
        &self,
        target: DeviceSoundProfile,
    ) -> Result<AppliedSoundProfile, CommandError> {
        // Marked first: if applying fails half-way, the next try must not mistake what the engine
        // holds for the sound of the device before.
        self.set_loaded(&target.device).await?;
        self.apply(&target.profile).await?;
        Ok(AppliedSoundProfile {
            device_label: Some(target.label),
            profile: target.profile,
        })
    }

    async fn load_shared(&self) -> Result<Option<AppliedSoundProfile>, CommandError> {
        let shared = self
            .db
            .get_app_setting(SHARED_SOUND_SETTING)
            .await?
            .and_then(|json| serde_json::from_str::<SoundProfile>(&json).ok());
        let Some(profile) = shared else {
            self.set_loaded("").await?;
            return Ok(None);
        };
        self.apply(&profile).await?;
        self.set_loaded("").await?;
        Ok(Some(AppliedSoundProfile {
            device_label: None,
            profile,
        }))
    }

    async fn apply(&self, profile: &SoundProfile) -> Result<(), CommandError> {
        let engine = self.engine.clone();
        let wanted = profile.clone();
        tokio::task::spawn_blocking(move || engine.apply_sound_profile(&wanted)).await??;
        if let Some(name) = &profile.auto_eq_name {
            self.note_auto_eq(name, profile.equalizer_bands);
        }
        crate::commands::integrations::search::loudness::set_analysis_enabled(
            profile.replaygain.mode != ReplayGainMode::Off,
        );
        // The parametric EQ is restored from this setting at start-up.
        let peq = serde_json::to_string(&profile.parametric_eq)
            .map_err(|e| CommandError::internal(format!("Cannot store the parametric EQ: {e}")))?;
        self.db
            .set_app_setting(domain::parametric_eq::PARAMETRIC_EQ_SETTING_KEY, &peq)
            .await?;
        Ok(())
    }
}

/// Finds where the sound goes now and loads that device's sound, telling the UI.
pub async fn follow_current_output(state: &AppState, app: &AppHandle) -> Result<(), CommandError> {
    if !state.sound_profiles.is_enabled() {
        return Ok(());
    }
    // Nothing to follow until the user opts a device in.
    if !state.sound_profiles.any_saved().await? {
        return Ok(());
    }
    let engine = state.engine.clone();
    let device = tokio::task::spawn_blocking(move || current_output_device(&engine)).await?;
    let Some(device) = device else {
        return Ok(());
    };
    if let Some(applied) = state.sound_profiles.follow(&device).await? {
        tracing::info!(
            "Loaded the sound of {}",
            applied
                .device_label
                .as_deref()
                .unwrap_or("all other devices")
        );
        if let Err(e) = app.emit(SOUND_PROFILE_EVENT, &applied) {
            tracing::warn!("Failed to announce the loaded sound profile: {e}");
        }
    }
    Ok(())
}

/// Follows output changes made outside the app (plugging in headphones).
pub fn spawn_sound_profile_watcher(app: AppHandle) {
    let state = app.state::<AppState>().inner().clone();
    let rt = state.rt.clone();
    rt.spawn(async move {
        let mut interval = tokio::time::interval(WATCH_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        let mut idle_ticks = 0;
        loop {
            interval.tick().await;
            // Playback that starts is noticed within one tick, so its device's sound is not late.
            let engine = state.engine.clone();
            let playback = tokio::task::spawn_blocking(move || engine.state()).await;
            if matches!(playback, Ok(PlaybackState::Playing)) {
                idle_ticks = 0;
            } else {
                idle_ticks = (idle_ticks + 1) % IDLE_WATCH_TICKS;
                if idle_ticks != 0 {
                    continue;
                }
            }
            if let Err(e) = follow_current_output(&state, &app).await {
                tracing::debug!("Could not follow the output device: {e}");
            }
        }
    });
}
