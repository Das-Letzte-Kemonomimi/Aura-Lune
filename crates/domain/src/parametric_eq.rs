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
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Peak => "peak",
            Self::LowShelf => "low-shelf",
            Self::HighShelf => "high-shelf",
        }
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::Peak => "PK",
            Self::LowShelf => "LSC",
            Self::HighShelf => "HSC",
        }
    }

    pub fn from_code(code: &str) -> Option<Self> {
        let normalized = code.trim().to_uppercase();
        match normalized.as_str() {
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
        let finite = |v: f64, fallback: f64| if v.is_finite() { v } else { fallback };
        Self {
            id: id.into(),
            filter_type,
            freq: finite(freq, 1000.0).clamp(MIN_PARAMETRIC_FREQ, MAX_PARAMETRIC_FREQ),
            gain_db: finite(gain_db, 0.0).clamp(MIN_PARAMETRIC_GAIN_DB, MAX_PARAMETRIC_GAIN_DB),
            q: finite(q, 1.0).clamp(MIN_PARAMETRIC_Q, MAX_PARAMETRIC_Q),
            enabled: true,
        }
    }

    /// Computes the bandwidth in Hz (bandwidth = freq / Q) for GStreamer.
    pub fn bandwidth_hz(&self) -> f64 {
        let freq = if self.freq.is_finite() {
            self.freq.clamp(MIN_PARAMETRIC_FREQ, MAX_PARAMETRIC_FREQ)
        } else {
            1000.0
        };
        let q = if self.q.is_finite() {
            self.q.clamp(MIN_PARAMETRIC_Q, MAX_PARAMETRIC_Q)
        } else {
            1.0
        };
        (freq / q).clamp(1.0, 20000.0)
    }
}

/// Full state of the multi-band parametric equaliser.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParametricEqState {
    /// Whether the parametric equaliser is on
    pub enabled: bool,
    /// Preamp gain in dB, to avoid digital clipping
    pub preamp_db: f64,
    /// The filter bands
    pub bands: Vec<ParametricBand>,
}

impl Default for ParametricEqState {
    fn default() -> Self {
        Self {
            enabled: false,
            preamp_db: 0.0,
            bands: Vec::new(),
        }
    }
}

/// `app_settings` key under which the host persists the parametric EQ state (JSON).
pub const PARAMETRIC_EQ_SETTING_KEY: &str = "parametric_eq_state";

/// Upper bound on restored bands; matches the engine's `equalizer-nbands` limit.
const MAX_RESTORED_BANDS: usize = 64;

impl ParametricEqState {
    pub fn new() -> Self {
        Self::default()
    }

    /// Restores a state saved as JSON, clamping every value to its valid range.
    ///
    /// Returns `None` for malformed JSON so a corrupt setting falls back to the
    /// default (PEQ off) instead of failing start-up.
    pub fn from_saved_json(json: &str) -> Option<Self> {
        let mut state: Self = serde_json::from_str(json).ok()?;
        state.preamp_db = if state.preamp_db.is_finite() {
            state.preamp_db.clamp(MIN_PREAMP_DB, MAX_PREAMP_DB)
        } else {
            0.0
        };
        state.bands.truncate(MAX_RESTORED_BANDS);
        for band in &mut state.bands {
            let finite = |v: f64, fallback: f64| if v.is_finite() { v } else { fallback };
            band.freq = finite(band.freq, 1000.0).clamp(MIN_PARAMETRIC_FREQ, MAX_PARAMETRIC_FREQ);
            band.gain_db =
                finite(band.gain_db, 0.0).clamp(MIN_PARAMETRIC_GAIN_DB, MAX_PARAMETRIC_GAIN_DB);
            band.q = finite(band.q, 1.0).clamp(MIN_PARAMETRIC_Q, MAX_PARAMETRIC_Q);
        }
        Some(state)
    }

    /// Creates a new state with the default set of 5 general-purpose parametric bands.
    pub fn with_default_bands() -> Self {
        Self {
            enabled: false,
            preamp_db: 0.0,
            bands: vec![
                ParametricBand::new("band-1", ParametricFilterType::LowShelf, 80.0, 0.0, 0.707),
                ParametricBand::new("band-2", ParametricFilterType::Peak, 250.0, 0.0, 1.414),
                ParametricBand::new("band-3", ParametricFilterType::Peak, 1000.0, 0.0, 1.414),
                ParametricBand::new("band-4", ParametricFilterType::Peak, 4000.0, 0.0, 1.414),
                ParametricBand::new(
                    "band-5",
                    ParametricFilterType::HighShelf,
                    10000.0,
                    0.0,
                    0.707,
                ),
            ],
        }
    }

    /// Computes the maximum combined gain (preamp + max band gain) to detect clipping risk.
    pub fn max_effective_boost_db(&self) -> f64 {
        let max_band_gain = self
            .bands
            .iter()
            .filter(|b| b.enabled)
            .map(|b| b.gain_db.max(0.0))
            .fold(0.0f64, f64::max);
        self.preamp_db + max_band_gain
    }

    /// Suggests a safe preamp_db value that prevents clipping with the current bands.
    pub fn calculate_safe_preamp(&self) -> f64 {
        let max_boost = self
            .bands
            .iter()
            .filter(|b| b.enabled && b.gain_db > 0.0)
            .map(|b| b.gain_db)
            .fold(0.0f64, f64::max);
        if max_boost > 0.0 {
            -max_boost
        } else {
            0.0
        }
    }

    /// Resets every band to 0.0 dB and the preamp to 0.0 dB.
    pub fn reset_flat(&mut self) {
        self.preamp_db = 0.0;
        for band in &mut self.bands {
            band.gain_db = 0.0;
        }
    }

    /// Exports the configuration to the common EqualizerAPO / Peace text format.
    pub fn export_to_equalizer_apo(&self) -> String {
        let mut out = String::new();
        out.push_str(
            "# EqualizerAPO configuration generated by Auralune (Kitsune Player)
",
        );
        out.push_str(&format!("Preamp: {:.1} dB\n", self.preamp_db));

        for (idx, band) in self.bands.iter().enumerate() {
            let state = if band.enabled { "ON" } else { "OFF" };
            let ftype = band.filter_type.code();
            out.push_str(&format!(
                "Filter {}: {} {} Fc {:.1} Hz Gain {:.1} dB Q {:.2}\n",
                idx + 1,
                state,
                ftype,
                band.freq,
                band.gain_db,
                band.q
            ));
        }

        out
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
        let mut band_counter = 1;

        for line in text.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') || trimmed.starts_with(';') {
                continue;
            }

            // 1. Parse Preamp
            if trimmed.to_lowercase().starts_with("preamp:") {
                let parts: Vec<&str> = trimmed.split(':').collect();
                if parts.len() >= 2 {
                    let val_str = parts[1]
                        .trim()
                        .trim_end_matches("dB")
                        .trim_end_matches("db")
                        .trim();
                    if let Ok(val) = val_str.parse::<f64>() {
                        preamp_db = val.clamp(MIN_PREAMP_DB, MAX_PREAMP_DB);
                    }
                }
                continue;
            }

            // 2. Parse Filter lines
            // Examples:
            // Filter 1: ON PK Fc 31.0 Hz Gain 4.8 dB Q 1.41
            // Filter: ON LSC Fc 105 Hz Gain 3.5 dB Q 0.71
            if trimmed.to_lowercase().starts_with("filter") {
                let colon_pos = trimmed.find(':');
                let filter_body = if let Some(pos) = colon_pos {
                    trimmed[pos + 1..].trim()
                } else {
                    // No colon, e.g. "Filter ON PK..."
                    trimmed.strip_prefix("Filter").unwrap_or(trimmed).trim()
                };

                let tokens: Vec<&str> = filter_body.split_whitespace().collect();
                if tokens.is_empty() {
                    continue;
                }

                let mut enabled = true;
                let mut filter_type = ParametricFilterType::Peak;
                let mut freq = 1000.0;
                let mut gain_db = 0.0;
                let mut q = 1.414;

                let mut i = 0;
                while i < tokens.len() {
                    let token = tokens[i].to_uppercase();

                    if token == "ON" {
                        enabled = true;
                        i += 1;
                    } else if token == "OFF" {
                        enabled = false;
                        i += 1;
                    } else if let Some(ftype) = ParametricFilterType::from_code(&token) {
                        filter_type = ftype;
                        i += 1;
                    } else if token == "FC" && i + 1 < tokens.len() {
                        if let Ok(f) = tokens[i + 1].parse::<f64>() {
                            freq = f;
                        }
                        i += 2;
                        // Skip an optional "Hz"
                        if i < tokens.len() && tokens[i].eq_ignore_ascii_case("hz") {
                            i += 1;
                        }
                    } else if token == "GAIN" && i + 1 < tokens.len() {
                        if let Ok(g) = tokens[i + 1].parse::<f64>() {
                            gain_db = g;
                        }
                        i += 2;
                        // Skip an optional "dB"
                        if i < tokens.len() && tokens[i].eq_ignore_ascii_case("db") {
                            i += 1;
                        }
                    } else if token == "Q" && i + 1 < tokens.len() {
                        if let Ok(val) = tokens[i + 1].parse::<f64>() {
                            q = val;
                        }
                        i += 2;
                    } else {
                        i += 1;
                    }
                }

                let band_id = format!("band-{band_counter}");
                band_counter += 1;

                let mut band = ParametricBand::new(band_id, filter_type, freq, gain_db, q);
                band.enabled = enabled;
                bands.push(band);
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
    pub fn default_presets() -> Vec<Self> {
        vec![
            Self {
                id: "flat".into(),
                name: "Flat".into(),
                description: "Neutral, unaltered frequency response.".into(),
                state: ParametricEqState::with_default_bands(),
            },
            Self {
                id: "harman".into(),
                name: "Harman Target".into(),
                description: "Punchy bass and a clear top end modelled on the Harman target curve."
                    .into(),
                state: ParametricEqState {
                    enabled: true,
                    preamp_db: -5.5,
                    bands: vec![
                        ParametricBand::new("p1", ParametricFilterType::LowShelf, 105.0, 5.2, 0.71),
                        ParametricBand::new("p2", ParametricFilterType::Peak, 200.0, -1.5, 1.4),
                        ParametricBand::new("p3", ParametricFilterType::Peak, 1200.0, -2.0, 1.8),
                        ParametricBand::new("p4", ParametricFilterType::Peak, 3000.0, 3.5, 2.0),
                        ParametricBand::new(
                            "p5",
                            ParametricFilterType::HighShelf,
                            8000.0,
                            -1.0,
                            0.71,
                        ),
                    ],
                },
            },
            Self {
                id: "vocal-clarity".into(),
                name: "Vocal Clarity".into(),
                description:
                    "Boosts the speech and vocal range (1 kHz - 3.5 kHz) and trims muddy bass."
                        .into(),
                state: ParametricEqState {
                    enabled: true,
                    preamp_db: -3.0,
                    bands: vec![
                        ParametricBand::new(
                            "p1",
                            ParametricFilterType::LowShelf,
                            120.0,
                            -2.5,
                            0.71,
                        ),
                        ParametricBand::new("p2", ParametricFilterType::Peak, 400.0, -1.0, 1.2),
                        ParametricBand::new("p3", ParametricFilterType::Peak, 2400.0, 3.0, 1.8),
                        ParametricBand::new("p4", ParametricFilterType::Peak, 4500.0, 2.0, 2.0),
                        ParametricBand::new(
                            "p5",
                            ParametricFilterType::HighShelf,
                            10000.0,
                            1.5,
                            0.71,
                        ),
                    ],
                },
            },
            Self {
                id: "sub-bass-punch".into(),
                name: "Sub-Bass Punch".into(),
                description: "Lifts the lowest registers (30-80 Hz) without clouding the midrange."
                    .into(),
                state: ParametricEqState {
                    enabled: true,
                    preamp_db: -6.0,
                    bands: vec![
                        ParametricBand::new("p1", ParametricFilterType::Peak, 45.0, 5.8, 1.2),
                        ParametricBand::new("p2", ParametricFilterType::LowShelf, 90.0, 2.5, 0.71),
                        ParametricBand::new("p3", ParametricFilterType::Peak, 250.0, -2.0, 1.5),
                        ParametricBand::new("p4", ParametricFilterType::Peak, 1000.0, 0.0, 1.0),
                        ParametricBand::new(
                            "p5",
                            ParametricFilterType::HighShelf,
                            12000.0,
                            1.0,
                            0.71,
                        ),
                    ],
                },
            },
            Self {
                id: "de-esser".into(),
                name: "De-Esser".into(),
                description: "Precisely cuts harsh sibilance (s/sh/ch sounds) around 6-8 kHz."
                    .into(),
                state: ParametricEqState {
                    enabled: true,
                    preamp_db: 0.0,
                    bands: vec![
                        ParametricBand::new("p1", ParametricFilterType::Peak, 6200.0, -4.5, 3.5),
                        ParametricBand::new("p2", ParametricFilterType::Peak, 7800.0, -3.5, 3.0),
                    ],
                },
            },
        ]
    }
}
