use serde::{Deserialize, Serialize};

/// Centre frequencies of the 10-band graphic equaliser bands (in Hz).
pub const EQUALIZER_FREQUENCIES: [u32; 10] = [29, 59, 119, 237, 474, 947, 1889, 3770, 7523, 15011];

/// Band labels shown in the user interface.
pub const EQUALIZER_LABELS: [&str; 10] = [
    "31 Hz", "62 Hz", "125 Hz", "250 Hz", "500 Hz", "1 kHz", "2 kHz", "4 kHz", "8 kHz", "16 kHz",
];

pub const MIN_BAND_GAIN_DB: f64 = -24.0;
pub const MAX_BAND_GAIN_DB: f64 = 12.0;

/// Range of the graphic equalizer's own preamp (dB); AutoEQ profiles cut with it.
pub const EQ_PREAMP_MIN_DB: f64 = -24.0;
pub const EQ_PREAMP_MAX_DB: f64 = 12.0;

/// Graphic equaliser state.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EqualizerState {
    pub enabled: bool,
    pub bands: [f64; 10],
}

impl Default for EqualizerState {
    fn default() -> Self {
        Self {
            enabled: false,
            bands: [0.0; 10],
        }
    }
}

impl EqualizerState {
    pub fn new() -> Self {
        Self::default()
    }

    /// Clamps a band gain to the allowed range [-24.0 dB, +12.0 dB]. Non-finite maps to 0.0 dB.
    pub fn clamp_gain(gain: f64) -> f64 {
        if gain.is_finite() {
            gain.clamp(MIN_BAND_GAIN_DB, MAX_BAND_GAIN_DB)
        } else {
            0.0
        }
    }

    /// Sets the gain of the given band.
    pub fn set_band(&mut self, band_idx: usize, gain_db: f64) -> bool {
        if band_idx < 10 {
            self.bands[band_idx] = Self::clamp_gain(gain_db);
            true
        } else {
            false
        }
    }

    /// Resets every band to 0.0 dB (Flat).
    pub fn reset(&mut self) {
        self.bands = [0.0; 10];
    }
}

/// Group a built-in preset belongs to; the gallery shows one section per category.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum EqualizerPresetCategory {
    /// General-purpose curves (Flat, Bass Boost, Loudness, ...).
    Basic,
    /// Curves for a style of music.
    Genre,
    /// Curves that favour speech and singing.
    Voice,
    /// Corrections for common headphone or speaker traits.
    Headphone,
}

/// A ready-made equaliser sound profile.
///
/// `id` is the stable kebab-case key the frontend selects and localises by;
/// `name` is the English display text it falls back to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EqualizerPreset {
    pub id: String,
    pub name: String,
    pub category: EqualizerPresetCategory,
    pub bands: [f64; 10],
}

impl EqualizerPreset {
    pub fn new(
        id: impl Into<String>,
        name: impl Into<String>,
        category: EqualizerPresetCategory,
        bands: [f64; 10],
    ) -> Self {
        let mut clamped = [0.0; 10];
        for (i, val) in bands.iter().enumerate() {
            clamped[i] = EqualizerState::clamp_gain(*val);
        }
        Self {
            id: id.into(),
            name: name.into(),
            category,
            bands: clamped,
        }
    }

    /// The built-in sound presets, in the order the gallery lists them.
    ///
    /// Bands are 31 Hz, 62 Hz, 125 Hz, 250 Hz, 500 Hz, 1 kHz, 2 kHz, 4 kHz, 8 kHz, 16 kHz.
    pub fn default_presets() -> Vec<Self> {
        use EqualizerPresetCategory::{Basic, Genre, Headphone, Voice};
        vec![
            Self::new("flat", "Flat", Basic, [0.0; 10]),
            Self::new(
                "bass-boost",
                "Bass Boost",
                Basic,
                [6.0, 5.0, 4.0, 2.0, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0],
            ),
            Self::new(
                "bass-reducer",
                "Bass Reducer",
                Basic,
                [-6.0, -5.0, -3.5, -1.5, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
            ),
            Self::new(
                "treble-boost",
                "Treble Boost",
                Basic,
                [0.0, 0.0, 0.0, 0.0, 0.0, 0.5, 1.5, 3.0, 4.5, 5.0],
            ),
            Self::new(
                "loudness",
                "Loudness",
                Basic,
                [5.0, 3.5, 1.5, 0.0, -1.0, -0.5, 0.0, 1.5, 3.5, 4.5],
            ),
            Self::new(
                "v-shape",
                "V-Shape",
                Basic,
                [5.0, 4.0, 2.0, -1.0, -3.0, -3.0, -1.0, 2.0, 4.5, 5.0],
            ),
            Self::new(
                "anime-ost",
                "Anime OST / Clear Voice",
                Genre,
                [-1.0, 0.0, 1.0, 2.5, 3.5, 4.0, 3.0, 2.0, 1.5, 2.0],
            ),
            Self::new(
                "electronic",
                "Electronic / Dance",
                Genre,
                [5.0, 4.0, 2.0, 0.0, -1.0, 1.5, 3.0, 4.0, 4.5, 4.0],
            ),
            Self::new(
                "rock",
                "Rock",
                Genre,
                [4.5, 3.5, 2.0, 0.5, -0.5, 1.0, 2.5, 3.5, 4.0, 3.5],
            ),
            Self::new(
                "pop",
                "Pop",
                Genre,
                [1.5, 3.0, 4.0, 3.5, 2.0, 0.0, -1.0, 1.0, 2.5, 3.0],
            ),
            Self::new(
                "acoustic",
                "Classical / Acoustic",
                Genre,
                [3.5, 2.5, 1.5, 0.5, 0.0, 0.0, 1.0, 2.0, 2.5, 3.0],
            ),
            Self::new(
                "jazz",
                "Jazz",
                Genre,
                [3.0, 2.0, 1.0, 2.0, -1.5, -1.0, 0.0, 1.5, 2.5, 3.0],
            ),
            Self::new(
                "hip-hop",
                "Hip-Hop",
                Genre,
                [6.0, 5.0, 3.0, 1.0, 0.0, 0.5, 1.5, 1.0, 1.5, 2.0],
            ),
            Self::new(
                "metal",
                "Metal",
                Genre,
                [4.0, 3.0, 0.0, -2.0, -3.0, -1.0, 2.5, 4.0, 4.5, 3.0],
            ),
            Self::new(
                "lo-fi",
                "Lo-Fi",
                Genre,
                [2.0, 2.5, 2.0, 1.0, 0.5, 0.0, -1.5, -3.5, -6.0, -8.0],
            ),
            Self::new(
                "vocal-boost",
                "Vocal Boost",
                Voice,
                [-3.0, -2.5, -1.5, 0.0, 1.5, 3.0, 3.5, 2.5, 1.0, 0.0],
            ),
            Self::new(
                "podcast-speech",
                "Podcast / Speech",
                Voice,
                [-9.0, -7.0, -3.5, -1.0, 1.0, 3.0, 3.5, 2.0, 0.0, -4.0],
            ),
            Self::new(
                "warm-tamer",
                "Warm Tamer",
                Headphone,
                [-3.0, -3.5, -3.0, -2.0, -0.5, 0.0, 0.5, 1.0, 1.0, 0.5],
            ),
            Self::new(
                "treble-smoother",
                "Treble Smoother",
                Headphone,
                [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, -1.0, -3.0, -4.5, -3.0],
            ),
            Self::new(
                "laptop-speakers",
                "Laptop / Small Speakers",
                Headphone,
                [-6.0, -4.0, 1.0, 3.5, 2.0, 0.0, 1.0, 1.5, 1.0, 0.5],
            ),
        ]
    }
}

/// Range of the user preamp (always applied, independent of either equaliser).
pub const USER_PREAMP_MIN_DB: f64 = -15.0;
pub const USER_PREAMP_MAX_DB: f64 = 15.0;
/// Range of the combined gain applied by the shared preamp element.
pub const TOTAL_PREAMP_MIN_DB: f64 = -30.0;
pub const TOTAL_PREAMP_MAX_DB: f64 = 15.0;

/// Combined preamp gain in dB for the single preamp element of the pipeline.
///
/// The user preamp always counts; the graphic EQ preamp (manual, AutoEQ or Auto) and the
/// parametric EQ preamp count only while their equaliser is enabled.
pub fn combined_preamp_db(
    user_preamp_db: f64,
    graphic_eq_enabled: bool,
    graphic_eq_preamp_db: f64,
    parametric_eq_enabled: bool,
    parametric_eq_preamp_db: f64,
) -> f64 {
    let finite = |v: f64| if v.is_finite() { v } else { 0.0 };
    let user = finite(user_preamp_db).clamp(USER_PREAMP_MIN_DB, USER_PREAMP_MAX_DB);
    let geq = if graphic_eq_enabled {
        finite(graphic_eq_preamp_db)
    } else {
        0.0
    };
    let peq = if parametric_eq_enabled {
        finite(parametric_eq_preamp_db)
    } else {
        0.0
    };
    (user + geq + peq).clamp(TOTAL_PREAMP_MIN_DB, TOTAL_PREAMP_MAX_DB)
}

/// Maximum Bass Boost gain in dB (the UI offers 0–12 dB).
pub const BASS_BOOST_MAX_DB: f64 = 12.0;
/// Corner frequency of the Bass Boost low shelf in Hz.
pub const BASS_BOOST_FREQ_HZ: f64 = 120.0;

/// Clamps a requested Bass Boost gain to `0.0..=BASS_BOOST_MAX_DB`. Non-finite input means off.
pub fn clamp_bass_boost_db(db: f64) -> f64 {
    if db.is_finite() {
        db.clamp(0.0, BASS_BOOST_MAX_DB)
    } else {
        0.0
    }
}
