use crate::DomainError;
use serde::{Deserialize, Serialize};

/// Biquad filter type in the parametric equaliser.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum ParametricFilterType {
    /// Peak / bell filter
    #[default]
    #[serde(alias = "peak", alias = "pk", alias = "bell")]
    Peak,
    /// Low shelf filter
    #[serde(alias = "low_shelf", alias = "lowshelf", alias = "lsc")]
    LowShelf,
    /// High shelf filter
    #[serde(alias = "high_shelf", alias = "highshelf", alias = "hsc")]
    HighShelf,
}

impl ParametricFilterType {
    /// Reads the upper-case name of a type in an EqualizerAPO file.
    fn from_code(code: &str) -> Option<Self> {
        match code {
            "PK" | "PEAK" | "BELL" => Some(Self::Peak),
            "LSC" | "LSQ" | "LS" | "LOW_SHELF" | "LOWSHELF" => Some(Self::LowShelf),
            "HSC" | "HSQ" | "HS" | "HIGH_SHELF" | "HIGHSHELF" => Some(Self::HighShelf),
            _ => None,
        }
    }
}

pub const MIN_PARAMETRIC_FREQ: f64 = 10.0;
pub const MAX_PARAMETRIC_FREQ: f64 = 24000.0;
pub const MIN_PARAMETRIC_GAIN_DB: f64 = -24.0;
pub const MAX_PARAMETRIC_GAIN_DB: f64 = 12.0;
pub const MIN_PARAMETRIC_Q: f64 = 0.05;
pub const MAX_PARAMETRIC_Q: f64 = 20.0;
pub const MIN_PREAMP_DB: f64 = -30.0;
pub const MAX_PREAMP_DB: f64 = 12.0;

/// A single parametric equaliser band.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParametricBand {
    /// Band identifier (e.g. "band-1", "pk-1000")
    pub id: String,
    /// Filter type (Peak, LowShelf, HighShelf)
    pub filter_type: ParametricFilterType,
    /// Centre/cutoff frequency in Hz (10.0 Hz to 24000.0 Hz)
    pub freq: f64,
    /// Gain in dB (-30.0 dB to +24.0 dB)
    pub gain_db: f64,
    /// Filter quality factor Q (0.05 to 20.0)
    pub q: f64,
    /// Whether the band is active
    pub enabled: bool,
}

impl ParametricBand {
    pub fn new(
        id: impl Into<String>,
        filter_type: ParametricFilterType,
        freq: f64,
        gain_db: f64,
        q: f64,
    ) -> Self {
        Self {
            id: id.into(),
            filter_type,
            freq,
            gain_db,
            q,
            enabled: true,
        }
        .clamped()
    }

    /// The band with every value inside its valid range.
    fn clamped(self) -> Self {
        Self {
            freq: finite(self.freq, 1000.0).clamp(MIN_PARAMETRIC_FREQ, MAX_PARAMETRIC_FREQ),
            gain_db: finite(self.gain_db, 0.0)
                .clamp(MIN_PARAMETRIC_GAIN_DB, MAX_PARAMETRIC_GAIN_DB),
            q: finite(self.q, 1.0).clamp(MIN_PARAMETRIC_Q, MAX_PARAMETRIC_Q),
            ..self
        }
    }

    /// Computes the bandwidth in Hz (bandwidth = freq / Q) for GStreamer.
    pub fn bandwidth_hz(&self) -> f64 {
        let band = self.clone().clamped();
        (band.freq / band.q).clamp(1.0, 20000.0)
    }
}

fn finite(value: f64, fallback: f64) -> f64 {
    if value.is_finite() { value } else { fallback }
}

fn clamp_preamp(db: f64) -> f64 {
    finite(db, 0.0).clamp(MIN_PREAMP_DB, MAX_PREAMP_DB)
}

/// Full state of the multi-band parametric equaliser.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ParametricEqState {
    /// Whether the parametric equaliser is on
    pub enabled: bool,
    /// Preamp gain in dB, to avoid digital clipping
    pub preamp_db: f64,
    /// The filter bands
    pub bands: Vec<ParametricBand>,
}

/// `app_settings` key under which the host persists the parametric EQ state (JSON).
pub const PARAMETRIC_EQ_SETTING_KEY: &str = "parametric_eq_state";

/// Upper bound on restored bands; matches the engine's `equalizer-nbands` limit.
const MAX_RESTORED_BANDS: usize = 64;

impl ParametricEqState {
    /// Restores a state saved as JSON, clamping every value to its valid range.
    ///
    /// Returns `None` for malformed JSON so a corrupt setting falls back to the
    /// default (PEQ off) instead of failing start-up.
    pub fn from_saved_json(json: &str) -> Option<Self> {
        let mut state: Self = serde_json::from_str(json).ok()?;
        state.preamp_db = clamp_preamp(state.preamp_db);
        state.bands.truncate(MAX_RESTORED_BANDS);
        state.bands = state
            .bands
            .into_iter()
            .map(ParametricBand::clamped)
            .collect();
        Some(state)
    }

    /// Parses a text configuration in the EqualizerAPO / AutoEQ / Peace format.
    ///
    /// Supported line formats:
    /// `Preamp: -6.5 dB`
    /// `Filter 1: ON PK Fc 35 Hz Gain 4.8 dB Q 1.41`
    /// `Filter: ON LSC Fc 105 Hz Gain 3.2 dB Q 0.71`
    /// `Filter 3: OFF HSC Fc 8500 Hz Gain -2.0 dB Q 0.71`
    pub fn parse_equalizer_apo(text: &str) -> Result<Self, DomainError> {
        let mut preamp_db = 0.0;
        let mut bands = Vec::new();
        for line in text.lines().map(str::trim) {
            // `Filter ON PK ...` without a colon is read as well.
            let (key, body) = line.split_once(':').unwrap_or((line, line));
            let key = key.to_lowercase();
            if key == "preamp" {
                let number = body.trim().trim_end_matches(char::is_alphabetic).trim_end();
                if let Ok(db) = number.parse() {
                    preamp_db = clamp_preamp(db);
                }
            } else if key.starts_with("filter") && !body.trim().is_empty() {
                let id = format!("band-{}", bands.len() + 1);
                bands.push(Self::parse_filter(id, body));
            }
        }

        if bands.is_empty() {
            return Err(DomainError::Parse(
                "No filter bands (Filter: ...) found in the given text.".into(),
            ));
        }

        Ok(Self {
            enabled: true,
            preamp_db,
            bands,
        })
    }

    /// Reads `ON PK Fc 35 Hz Gain 4.8 dB Q 1.41`. Words it does not know, such as the units, are
    /// skipped, and a value that is missing keeps its default.
    fn parse_filter(id: String, body: &str) -> ParametricBand {
        let mut band = ParametricBand {
            id,
            filter_type: ParametricFilterType::Peak,
            freq: 1000.0,
            gain_db: 0.0,
            q: 1.414,
            enabled: true,
        };
        let mut words = body.split_whitespace();
        while let Some(word) = words.next() {
            let word = word.to_uppercase();
            let value = match word.as_str() {
                "ON" | "OFF" => {
                    band.enabled = word == "ON";
                    continue;
                }
                "FC" => &mut band.freq,
                "GAIN" => &mut band.gain_db,
                "Q" => &mut band.q,
                code => {
                    band.filter_type =
                        ParametricFilterType::from_code(code).unwrap_or(band.filter_type);
                    continue;
                }
            };
            if let Some(Ok(number)) = words.next().map(str::parse) {
                *value = number;
            }
        }
        band.clamped()
    }
}

/// A ready-made parametric equaliser preset.
///
/// `id` is the stable kebab-case key the frontend selects and localises by;
/// `name` and `description` are the English texts it falls back to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParametricEqPreset {
    pub id: String,
    pub name: String,
    pub description: String,
    pub state: ParametricEqState,
}

impl ParametricEqPreset {
    fn new(
        id: &str,
        name: &str,
        description: &str,
        preamp_db: f64,
        bands: Vec<ParametricBand>,
    ) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            description: description.into(),
            state: ParametricEqState {
                enabled: true,
                preamp_db,
                bands,
            },
        }
    }

    pub fn default_presets() -> Vec<Self> {
        let low_shelf = |id, freq, gain_db, q| {
            ParametricBand::new(id, ParametricFilterType::LowShelf, freq, gain_db, q)
        };
        let peak = |id, freq, gain_db, q| {
            ParametricBand::new(id, ParametricFilterType::Peak, freq, gain_db, q)
        };
        let high_shelf = |id, freq, gain_db, q| {
            ParametricBand::new(id, ParametricFilterType::HighShelf, freq, gain_db, q)
        };
        let mut flat = Self::new(
            "flat",
            "Flat",
            "Neutral, unaltered frequency response.",
            0.0,
            vec![
                low_shelf("band-1", 80.0, 0.0, 0.707),
                peak("band-2", 250.0, 0.0, 1.414),
                peak("band-3", 1000.0, 0.0, 1.414),
                peak("band-4", 4000.0, 0.0, 1.414),
                high_shelf("band-5", 10000.0, 0.0, 0.707),
            ],
        );
        flat.state.enabled = false;
        vec![
            flat,
            Self::new(
                "harman",
                "Harman Target",
                "Punchy bass and a clear top end modelled on the Harman target curve.",
                -5.5,
                vec![
                    low_shelf("p1", 105.0, 5.2, 0.71),
                    peak("p2", 200.0, -1.5, 1.4),
                    peak("p3", 1200.0, -2.0, 1.8),
                    peak("p4", 3000.0, 3.5, 2.0),
                    high_shelf("p5", 8000.0, -1.0, 0.71),
                ],
            ),
            Self::new(
                "vocal-clarity",
                "Vocal Clarity",
                "Boosts the speech and vocal range (1 kHz - 3.5 kHz) and trims muddy bass.",
                -3.0,
                vec![
                    low_shelf("p1", 120.0, -2.5, 0.71),
                    peak("p2", 400.0, -1.0, 1.2),
                    peak("p3", 2400.0, 3.0, 1.8),
                    peak("p4", 4500.0, 2.0, 2.0),
                    high_shelf("p5", 10000.0, 1.5, 0.71),
                ],
            ),
            Self::new(
                "sub-bass-punch",
                "Sub-Bass Punch",
                "Lifts the lowest registers (30-80 Hz) without clouding the midrange.",
                -6.0,
                vec![
                    peak("p1", 45.0, 5.8, 1.2),
                    low_shelf("p2", 90.0, 2.5, 0.71),
                    peak("p3", 250.0, -2.0, 1.5),
                    peak("p4", 1000.0, 0.0, 1.0),
                    high_shelf("p5", 12000.0, 1.0, 0.71),
                ],
            ),
            Self::new(
                "de-esser",
                "De-Esser",
                "Precisely cuts harsh sibilance (s/sh/ch sounds) around 6-8 kHz.",
                0.0,
                vec![peak("p1", 6200.0, -4.5, 3.5), peak("p2", 7800.0, -3.5, 3.0)],
            ),
        ]
    }
}
