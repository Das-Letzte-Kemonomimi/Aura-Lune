//! Graphic (10-band) and parametric equalizers.

use super::*;

/// A graphic EQ preamp inside the engine's range; a value that is not a number means no preamp.
fn clamp_eq_preamp(preamp_db: f64) -> f64 {
    if preamp_db.is_finite() {
        preamp_db.clamp(
            domain::equalizer::EQ_PREAMP_MIN_DB,
            domain::equalizer::EQ_PREAMP_MAX_DB,
        )
    } else {
        0.0
    }
}

impl AudioEngine {
    /// Returns the current gains of the 10 graphic equalizer bands (in dB).
    pub fn get_equalizer_bands(&self) -> [f64; 10] {
        let inner = self.inner.lock_safe();
        inner.effects.equalizer_state.bands
    }

    /// Whether the graphic equalizer is enabled.
    pub fn is_equalizer_enabled(&self) -> bool {
        let inner = self.inner.lock_safe();
        inner.effects.equalizer_state.enabled
    }

    /// Enables or disables the graphic equalizer (bypass, without removing it from the pipeline).
    pub fn set_equalizer_enabled(&self, enabled: bool) {
        let mut inner = self.inner.lock_safe();
        inner.effects.equalizer_state.enabled = enabled;
        if let Ok(transform) = inner
            .equalizer
            .clone()
            .dynamic_cast::<gst_base::BaseTransform>()
        {
            transform.set_passthrough(!enabled);
        }
        for i in 0..10 {
            let val = if enabled {
                inner.effects.equalizer_state.bands[i]
            } else {
                0.0
            };
            inner.equalizer.set_property(&format!("band{i}"), val);
        }
        inner.update_preamp_volume();
    }

    /// Sets the gain of one graphic equalizer band (in dB: -24.0 to +12.0).
    /// Never changes the enabled state: while the equalizer is off the gain is only stored, and
    /// reaches the filter when the user switches the equalizer on.
    pub fn set_equalizer_band(&self, band: usize, gain_db: f64) -> Result<(), AudioEngineError> {
        let mut inner = self.inner.lock_safe();
        if inner.effects.equalizer_state.set_band(band, gain_db) {
            inner.apply_equalizer_bands();
        }
        inner.update_preamp_volume();
        Ok(())
    }

    /// Sets the gains of all 10 graphic equalizer bands at once.
    /// Never changes the enabled state (see [`Self::set_equalizer_band`]).
    pub fn set_equalizer_bands(&self, bands: &[f64; 10]) -> Result<(), AudioEngineError> {
        let mut inner = self.inner.lock_safe();
        for (i, &gain) in bands.iter().enumerate() {
            inner.effects.equalizer_state.set_band(i, gain);
        }
        inner.apply_equalizer_bands();
        inner.update_preamp_volume();
        Ok(())
    }

    /// Sets the graphic equalizer preamp gain in dB.
    pub fn set_equalizer_preamp(&self, preamp_db: f64) {
        let mut inner = self.inner.lock_safe();
        inner.effects.eq_preamp_db = clamp_eq_preamp(preamp_db);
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

    /// Sets the whole graphic equalizer in one step under a single lock: the preamp first, then
    /// the bands, then the switch. A boost never reaches the output with the previous preamp.
    pub(super) fn apply_graphic_eq(&self, bands: &[f64; 10], preamp_db: f64, enabled: bool) {
        let mut inner = self.inner.lock_safe();
        inner.effects.eq_preamp_db = clamp_eq_preamp(preamp_db);
        for (i, &gain) in bands.iter().enumerate() {
            inner.effects.equalizer_state.set_band(i, gain);
        }
        inner.effects.equalizer_state.enabled = enabled;
        if let Ok(transform) = inner
            .equalizer
            .clone()
            .dynamic_cast::<gst_base::BaseTransform>()
        {
            transform.set_passthrough(!enabled);
        }
        inner.apply_equalizer_bands();
        inner.update_preamp_volume();
    }

    /// Returns the current graphic equalizer preamp gain in dB.
    pub fn get_equalizer_preamp(&self) -> f64 {
        let inner = self.inner.lock_safe();
        inner.effects.eq_preamp_db
    }

    /// Sets the user preamp in dB (-15.0 to +15.0). It is always applied, even with both
    /// equalizers off, and adds to the EQ-coupled preamps on the shared preamp element.
    pub fn set_user_preamp(&self, preamp_db: f64) {
        let mut inner = self.inner.lock_safe();
        inner.effects.user_preamp_db = if preamp_db.is_finite() {
            preamp_db.clamp(
                domain::equalizer::USER_PREAMP_MIN_DB,
                domain::equalizer::USER_PREAMP_MAX_DB,
            )
        } else {
            0.0
        };
        inner.update_preamp_volume();
    }

    /// Returns the current user preamp in dB.
    pub fn get_user_preamp(&self) -> f64 {
        self.inner.lock_safe().effects.user_preamp_db
    }

    /// Returns the gain (dB) the shared preamp element currently applies: user preamp plus
    /// the preamps of the enabled equalizers, clamped to the total range.
    pub fn effective_preamp_db(&self) -> f64 {
        let linear: f64 = self.inner.lock_safe().peq_preamp.property("volume");
        if !linear.is_finite() || linear <= 0.0 {
            return domain::equalizer::TOTAL_PREAMP_MIN_DB;
        }
        (20.0 * linear.log10()).clamp(
            domain::equalizer::TOTAL_PREAMP_MIN_DB,
            domain::equalizer::TOTAL_PREAMP_MAX_DB,
        )
    }

    // ==========================================
    // PARAMETRIC EQUALIZER (PEQ)
    // ==========================================

    /// Returns the current parametric equalizer state.
    pub fn get_parametric_eq_state(&self) -> ParametricEqState {
        let inner = self.inner.lock_safe();
        inner.effects.parametric_eq_state.clone()
    }

    /// Whether the parametric equalizer is enabled.
    pub fn is_parametric_eq_enabled(&self) -> bool {
        let inner = self.inner.lock_safe();
        inner.effects.parametric_eq_state.enabled
    }

    /// Sets and applies the complete parametric equalizer state (bands, preamp, bypass).
    pub fn set_parametric_eq_state(
        &self,
        state: &ParametricEqState,
    ) -> Result<(), AudioEngineError> {
        let mut inner = self.inner.lock_safe();
        inner.effects.parametric_eq_state = state.clone();

        let enabled = state.enabled;

        // 1. Synchronised preamp (EQ + PEQ)
        inner.update_preamp_volume();

        // 2. Parametric equalizer bands
        let num_bands = (state.bands.len().max(1) as u32).min(64);
        let current_num_bands: u32 = inner.peq_equalizer.property("num-bands");
        if current_num_bands != num_bands {
            inner.peq_equalizer.set_property("num-bands", num_bands);
        }

        if let Ok(child_proxy) = inner
            .peq_equalizer
            .clone()
            .dynamic_cast::<gst::ChildProxy>()
        {
            for (i, band) in state.bands.iter().take(64).enumerate() {
                if let Some(child) = child_proxy.child_by_index(i as u32) {
                    let gain = if enabled && band.enabled && band.gain_db.is_finite() {
                        band.gain_db.clamp(
                            domain::MIN_PARAMETRIC_GAIN_DB,
                            domain::MAX_PARAMETRIC_GAIN_DB,
                        )
                    } else {
                        0.0
                    };
                    let freq = if band.freq.is_finite() {
                        band.freq
                            .clamp(domain::MIN_PARAMETRIC_FREQ, domain::MAX_PARAMETRIC_FREQ)
                    } else {
                        1000.0
                    };
                    let bw_raw = band.bandwidth_hz();
                    let bandwidth = if bw_raw.is_finite() {
                        bw_raw.clamp(1.0, 24000.0)
                    } else {
                        1000.0
                    };
                    child.set_property("freq", freq);
                    child.set_property("bandwidth", bandwidth);
                    child.set_property("gain", gain);
                    let type_str = match band.filter_type {
                        domain::ParametricFilterType::Peak => "peak",
                        domain::ParametricFilterType::LowShelf => "low-shelf",
                        domain::ParametricFilterType::HighShelf => "high-shelf",
                    };
                    child.set_property_from_str("type", type_str);
                }
            }
            if state.bands.is_empty() {
                if let Some(child) = child_proxy.child_by_index(0) {
                    child.set_property("gain", 0.0f64);
                }
            }
        }

        if let Ok(transform) = inner
            .peq_equalizer
            .clone()
            .dynamic_cast::<gst_base::BaseTransform>()
        {
            transform.set_passthrough(!enabled || state.bands.is_empty());
        }

        Ok(())
    }

    /// Enables or disables the parametric equalizer (bypass).
    pub fn set_parametric_eq_enabled(&self, enabled: bool) -> Result<(), AudioEngineError> {
        let mut state = {
            let inner = self.inner.lock_safe();
            inner.effects.parametric_eq_state.clone()
        };
        state.enabled = enabled;
        self.set_parametric_eq_state(&state)
    }

    /// Sets the PEQ preamp gain in dB.
    pub fn set_parametric_eq_preamp(&self, preamp_db: f64) -> Result<(), AudioEngineError> {
        let mut state = {
            let inner = self.inner.lock_safe();
            inner.effects.parametric_eq_state.clone()
        };
        state.preamp_db = preamp_db;
        self.set_parametric_eq_state(&state)
    }

    // ==========================================
    // DYNAMICS STUDIO (COMPRESSOR, SATURATOR, LIMITER)
    // ==========================================
}
