//! Graphic (10-band) and parametric equalizers.

use super::*;
use domain::ParametricFilterType;
use domain::equalizer::{
    EQ_PREAMP_MAX_DB, EQ_PREAMP_MIN_DB, TOTAL_PREAMP_MAX_DB, TOTAL_PREAMP_MIN_DB,
    USER_PREAMP_MAX_DB, USER_PREAMP_MIN_DB,
};
use domain::parametric_eq::ParametricBand;

/// The most bands of the parametric equalizer that reach the filter.
const MAX_PARAMETRIC_BANDS: usize = 64;

impl AudioEngine {
    /// Enables or disables the graphic equalizer (bypass, without removing it from the pipeline).
    pub fn set_equalizer_enabled(&self, enabled: bool) {
        let mut inner = self.inner.lock_safe();
        inner.effects.equalizer_state.enabled = enabled;
        inner.apply_equalizer();
    }

    /// Sets the gain of one graphic equalizer band (in dB: -24.0 to +12.0).
    /// Never changes the enabled state: while the equalizer is off the gain is only stored, and
    /// reaches the filter when the user switches the equalizer on.
    pub fn set_equalizer_band(&self, band: usize, gain_db: f64) -> Result<(), AudioEngineError> {
        let mut inner = self.inner.lock_safe();
        inner.effects.equalizer_state.set_band(band, gain_db);
        inner.apply_equalizer();
        Ok(())
    }

    /// Sets the gains of all 10 graphic equalizer bands at once.
    /// Never changes the enabled state (see [`Self::set_equalizer_band`]).
    pub fn set_equalizer_bands(&self, bands: &[f64; 10]) -> Result<(), AudioEngineError> {
        let mut inner = self.inner.lock_safe();
        inner.effects.equalizer_state.bands = bands.map(EqualizerState::clamp_gain);
        inner.apply_equalizer();
        Ok(())
    }

    /// Sets the graphic equalizer preamp gain in dB; a value that is not a number means none.
    pub fn set_equalizer_preamp(&self, preamp_db: f64) {
        let mut inner = self.inner.lock_safe();
        inner.effects.eq_preamp_db =
            clamp_finite(preamp_db, EQ_PREAMP_MIN_DB..=EQ_PREAMP_MAX_DB, 0.0);
        inner.update_preamp_volume();
    }

    /// Applies an AutoEQ profile: its bands and preamp, with the equalizer switched on.
    pub fn apply_auto_eq_profile(
        &self,
        bands: &[f64; 10],
        preamp_db: f64,
    ) -> Result<(), AudioEngineError> {
        self.apply_graphic_eq(bands, preamp_db, true);
        Ok(())
    }

    /// Sets the whole graphic equalizer in one step under a single lock, so a boost never reaches
    /// the output with the previous preamp.
    pub(super) fn apply_graphic_eq(&self, bands: &[f64; 10], preamp_db: f64, enabled: bool) {
        let mut inner = self.inner.lock_safe();
        inner.effects.eq_preamp_db =
            clamp_finite(preamp_db, EQ_PREAMP_MIN_DB..=EQ_PREAMP_MAX_DB, 0.0);
        inner.effects.equalizer_state = EqualizerState {
            enabled,
            bands: bands.map(EqualizerState::clamp_gain),
        };
        inner.apply_equalizer();
    }

    /// Sets the user preamp in dB (-15.0 to +15.0). It is always applied, even with both
    /// equalizers off, and adds to the EQ-coupled preamps on the shared preamp element.
    pub fn set_user_preamp(&self, preamp_db: f64) {
        let mut inner = self.inner.lock_safe();
        inner.effects.user_preamp_db =
            clamp_finite(preamp_db, USER_PREAMP_MIN_DB..=USER_PREAMP_MAX_DB, 0.0);
        inner.update_preamp_volume();
    }

    /// Returns the gain (dB) the shared preamp element currently applies: user preamp plus
    /// the preamps of the enabled equalizers, clamped to the total range.
    pub fn effective_preamp_db(&self) -> f64 {
        let linear: f64 = self.graph.peq_preamp.property("volume");
        (20.0 * linear.log10()).clamp(TOTAL_PREAMP_MIN_DB, TOTAL_PREAMP_MAX_DB)
    }

    /// Returns the current parametric equalizer state.
    pub fn get_parametric_eq_state(&self) -> ParametricEqState {
        self.inner.lock_safe().effects.parametric_eq_state.clone()
    }

    /// Sets and applies the complete parametric equalizer state (bands, preamp, bypass).
    pub fn set_parametric_eq_state(
        &self,
        state: &ParametricEqState,
    ) -> Result<(), AudioEngineError> {
        let mut inner = self.inner.lock_safe();
        inner.effects.parametric_eq_state = state.clone();
        inner.update_preamp_volume();

        let equalizer = &self.graph.peq_equalizer;
        let num_bands = state.bands.len().clamp(1, MAX_PARAMETRIC_BANDS) as u32;
        if equalizer.property::<u32>("num-bands") != num_bands {
            equalizer.set_property("num-bands", num_bands);
        }
        if let Some(proxy) = equalizer.dynamic_cast_ref::<gst::ChildProxy>() {
            for (i, band) in (0..num_bands).zip(&state.bands) {
                if let Some(child) = proxy.child_by_index(i) {
                    apply_parametric_band(&child, band, state.enabled);
                }
            }
        }
        set_passthrough(equalizer, !state.enabled || state.bands.is_empty());
        Ok(())
    }
}

fn apply_parametric_band(child: &glib::Object, band: &ParametricBand, enabled: bool) {
    let gain = if enabled && band.enabled {
        band.gain_db
    } else {
        0.0
    };
    let gain_range = domain::MIN_PARAMETRIC_GAIN_DB..=domain::MAX_PARAMETRIC_GAIN_DB;
    let freq_range = domain::MIN_PARAMETRIC_FREQ..=domain::MAX_PARAMETRIC_FREQ;
    let filter = match band.filter_type {
        ParametricFilterType::Peak => "peak",
        ParametricFilterType::LowShelf => "low-shelf",
        ParametricFilterType::HighShelf => "high-shelf",
    };
    child.set_property("freq", clamp_finite(band.freq, freq_range, 1000.0));
    let bandwidth = clamp_finite(band.bandwidth_hz(), 1.0..=24_000.0, 1000.0);
    child.set_property("bandwidth", bandwidth);
    child.set_property("gain", clamp_finite(gain, gain_range, 0.0));
    child.set_property_from_str("type", filter);
}
