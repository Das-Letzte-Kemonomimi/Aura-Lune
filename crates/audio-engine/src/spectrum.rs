//! Turns FFT bins into visualisation bands.
//!
//! Pure functions (no GStreamer), tested in `tests/it/spectrum_test.rs`.

/// Lower bound of the analyser scale (dBFS); quieter bands become 0.
pub const SPECTRUM_FLOOR_DB: f32 = -75.0;
/// Number of bands per channel emitted to the UI (`BAND_COUNT` in `src/utils/spectrumBands.ts`).
pub const DISPLAY_BANDS: usize = 64;
/// Bands below this frequency come from the long FFT, the others from the short one. Bass notes lie
/// a few Hz apart and need the long one; hits in the treble need the short one to stay crisp.
pub const CROSSOVER_HZ: f32 = 500.0;
/// Equivalent noise bandwidth of the Hann window in bins. Dividing a sum of bins by it makes both
/// a sine and noise read their true level.
const WINDOW_ENBW_BINS: f32 = 1.5;
/// Frequency range covered by the display bands (30 Hz sub-bass to 20 kHz air).
pub const DISPLAY_MIN_HZ: f32 = 30.0;
pub const DISPLAY_MAX_HZ: f32 = 20_000.0;

/// The two FFTs of a frame. Their lengths grow with the sample rate, so bins keep their width.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Resolution {
    /// 8192 points at 44.1 / 48 kHz: bins about 6 Hz wide, 170 ms of audio.
    Long,
    /// 2048 points at 44.1 / 48 kHz: bins about 23 Hz wide, 43 ms of audio. Any shorter and a hit
    /// could fall between the windows of two frames.
    Short,
}

impl Resolution {
    pub fn fft_size(self, sample_rate: u32) -> usize {
        let size_at_48k: u64 = match self {
            Self::Long => 8192,
            Self::Short => 2048,
        };
        (u64::from(sample_rate) * size_at_48k)
            .div_ceil(48_000)
            .next_power_of_two()
            .clamp(size_at_48k / 4, size_at_48k * 4) as usize
    }
}

/// Normalises a dBFS level (`SPECTRUM_FLOOR_DB..=0`) to `0.0..=1.0`.
pub fn normalize_db(db: f32) -> f32 {
    ((db - SPECTRUM_FLOOR_DB) / -SPECTRUM_FLOOR_DB).clamp(0.0, 1.0)
}

/// Edges of the display bands (Hz). Neighbours share an edge, so no power is counted twice.
pub fn band_edges(sample_rate: u32) -> [f32; DISPLAY_BANDS + 1] {
    let nyquist = sample_rate.max(2) as f32 / 2.0;
    let max_hz = DISPLAY_MAX_HZ.min(nyquist);
    let min_hz = DISPLAY_MIN_HZ.min(max_hz * 0.5);
    let octaves = max_hz / min_hz;
    std::array::from_fn(|edge| min_hz * octaves.powf(edge as f32 / DISPLAY_BANDS as f32))
}

/// Which FFT measures the band that starts at `from_hz`.
pub fn resolution_at(from_hz: f32) -> Resolution {
    if from_hz < CROSSOVER_HZ {
        Resolution::Long
    } else {
        Resolution::Short
    }
}

/// The bins of an FFT that make up one band.
///
/// A band is the power of its bins added up (a bin on an edge is split between its neighbours), so
/// its level does not depend on the FFT size and pink noise draws a flat line.
#[derive(Debug, Clone)]
pub struct BandBins {
    first: usize,
    /// How much of each bin, from `first` on, lies in the band.
    shares: Vec<f32>,
}

impl BandBins {
    /// The band `from_hz..to_hz` in an FFT of `size` points.
    pub fn new([from_hz, to_hz]: [f32; 2], sample_rate: u32, size: usize) -> Self {
        // In fractional bins, where bin `i` covers `i - 0.5 .. i + 0.5`.
        let bins_per_hz = size as f32 / sample_rate.max(1) as f32;
        let (from, to) = (from_hz * bins_per_hz, to_hz * bins_per_hz);
        // Bin 0 is the DC offset, never part of a band.
        let first = (from.round() as usize).max(1);
        let last = (to.round() as usize).min(size / 2);
        let share = |bin: usize| {
            let centre = bin as f32;
            (to.min(centre + 0.5) - from.max(centre - 0.5)).max(0.0)
        };
        Self {
            first,
            shares: (first..=last).map(share).collect(),
        }
    }

    /// The level (`0.0..=1.0`) of the band in both channels. `powers_at` gives the left and right
    /// power of a bin, scaled so that the centre bin of a full-scale sine is 1.
    pub fn levels(&self, powers_at: impl Fn(usize) -> [f32; 2]) -> [f32; 2] {
        (self.first..)
            .zip(&self.shares)
            .fold([0.0f32; 2], |[left, right], (bin, share)| {
                let [l, r] = powers_at(bin);
                [left + share * l, right + share * r]
            })
            .map(|power| normalize_db(10.0 * (power / WINDOW_ENBW_BINS).log10()))
    }
}
