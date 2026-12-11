//! Per-output-device sound profiles: what one remembers, and what a change of device does.

use crate::{CrossfeedConfig, ParametricEqState, ReplayGainConfig};
use serde::{Deserialize, Serialize};

/// The sound settings remembered for one output device.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SoundProfile {
    pub equalizer_enabled: bool,
    pub equalizer_bands: [f64; 10],
    /// The graphic equalizer's own preamp (an AutoEQ profile cuts with it).
    pub equalizer_preamp_db: f64,
    /// Name of the AutoEQ profile the graphic equalizer holds, when it holds one.
    #[serde(default)]
    pub auto_eq_name: Option<String>,
    pub parametric_eq: ParametricEqState,
    pub crossfeed: CrossfeedConfig,
    pub replaygain: ReplayGainConfig,
}

/// What has to happen when sound moves to another device.
///
/// Devices without a profile share one sound. It is set aside while a device with a profile is in
/// use and comes back afterwards, so headphone settings never follow onto the speakers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProfileSwitch {
    /// The same sound stays loaded.
    Keep,
    /// Shared sound to a device's own: set the shared one aside, load the device's.
    Enter,
    /// One device's sound to another's: save the first, load the second.
    Swap,
    /// A device's sound back to the shared one: save the first, restore the shared one.
    Leave,
}

/// `loaded` is the device whose profile is in effect now, `target` the new output device if it
/// has a profile. `None` stands for the shared sound in both.
pub fn plan_switch(loaded: Option<&str>, target: Option<&str>) -> ProfileSwitch {
    match (loaded, target) {
        (None, None) => ProfileSwitch::Keep,
        (None, Some(_)) => ProfileSwitch::Enter,
        (Some(_), None) => ProfileSwitch::Leave,
        (Some(old), Some(new)) if old == new => ProfileSwitch::Keep,
        (Some(_), Some(_)) => ProfileSwitch::Swap,
    }
}
