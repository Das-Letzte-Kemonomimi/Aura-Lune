//! The part of the sound that follows the output device (see [`SoundProfile`]).

use super::*;
use domain::SoundProfile;

impl AudioEngine {
    /// The device-dependent settings as they are in effect now. The engine does not know which
    /// AutoEQ profile filled the graphic equalizer, so `auto_eq_name` is left to the caller.
    pub fn sound_profile(&self) -> SoundProfile {
        let inner = self.inner.lock_safe();
        SoundProfile {
            equalizer_enabled: inner.effects.equalizer_state.enabled,
            equalizer_bands: inner.effects.equalizer_state.bands,
            equalizer_preamp_db: inner.effects.eq_preamp_db,
            auto_eq_name: None,
            parametric_eq: inner.effects.parametric_eq_state.clone(),
            crossfeed: inner.effects.crossfeed_config,
            replaygain: inner.effects.replaygain_config,
        }
    }

    /// Loads a sound profile. Parts that already match are left alone: setting ReplayGain again
    /// would drop the Album Gain choice that Auto mode made for the album playing now.
    pub fn apply_sound_profile(&self, profile: &SoundProfile) -> Result<(), AudioEngineError> {
        self.apply_graphic_eq(
            &profile.equalizer_bands,
            profile.equalizer_preamp_db,
            profile.equalizer_enabled,
        );
        let current = self.sound_profile();
        if current.parametric_eq != profile.parametric_eq {
            self.set_parametric_eq_state(&profile.parametric_eq)?;
        }
        if current.crossfeed != profile.crossfeed {
            self.set_crossfeed(profile.crossfeed)?;
        }
        if current.replaygain != profile.replaygain {
            self.set_replaygain(profile.replaygain)?;
        }
        Ok(())
    }
}
