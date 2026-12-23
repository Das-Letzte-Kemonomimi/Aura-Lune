//! Turns GStreamer spectrum analyser (`spectrum`) data into visualisation bands.
//!
//! Pure functions (no GStreamer), tested in `tests/it/spectrum_test.rs`.

use std::time::Duration;

/// Lower bound of the visualisation's dynamic range (dBFS).
pub const SPECTRUM_FLOOR_DB: f32 = -75.0;
/// Number of bands per channel emitted to the UI.
pub const DISPLAY_BANDS: usize = 32;
/// Level below which the `spectrum` element clips a bin. Far under [`SPECTRUM_FLOOR_DB`], because
/// a band adds up many bins that are each quieter than the band.
pub const ANALYSER_THRESHOLD_DB: i32 = -120;
/// FFT length at 44.1 / 48 kHz; it grows with the sample rate, so a bin stays about 11 Hz wide.
const FFT_SIZE_AT_48K: u64 = 4096;
const MIN_FFT_SIZE: u64 = 1024;
const MAX_FFT_SIZE: u64 = 16_384;
/// `spectrum` applies a Hamming window (coherent gain 0.53836) and reports `|X|² / N²` of the
/// one-sided transform, so a full-scale sine reads `20·log10(0.53836 / 2)` = -11.4 dB.
const ANALYSER_GAIN: f32 = (2.0 / 0.53836) * (2.0 / 0.53836);
/// Equivalent noise bandwidth of that window in bins. Dividing a sum of bins by it makes both a
/// sine and noise read their true level.
const WINDOW_ENBW_BINS: f32 = 1.3677;
/// Interval between `spectrum` analyser messages. Must match the playback ticker's
/// playing interval, so every tick has exactly one fresh frame to show. Shorter than the FFT,
/// so consecutive windows overlap and no sample is skipped.
pub const SPECTRUM_INTERVAL: Duration = Duration::from_millis(50);
/// Sample rate assumed when the analyser caps are not known yet.
pub const DEFAULT_SAMPLE_RATE: u32 = 44_100;
/// Lowest and highest edge (Hz) of the logarithmic display bands.
pub const DISPLAY_MIN_HZ: f32 = 30.0;
pub const DISPLAY_MAX_HZ: f32 = 20_000.0;

/// Value of the `spectrum` element's `bands` property for a sample rate (FFT size `2 * bands - 2`).
pub fn analyser_bands(sample_rate: u32) -> u32 {
    let size = (u64::from(sample_rate) * FFT_SIZE_AT_48K)
        .div_ceil(48_000)
        .next_power_of_two()
        .clamp(MIN_FFT_SIZE, MAX_FFT_SIZE);
    (size / 2 + 1) as u32
}

/// Mid-point of the analysis window behind a message, relative to the start of its interval.
/// Negative when the window reaches back further than the interval.
pub fn window_centre_secs(bins: usize, sample_rate: u32, interval: Duration) -> f64 {
    let fft_size = 2 * bins.saturating_sub(1);
    interval.as_secs_f64() - fft_size as f64 / 2.0 / f64::from(sample_rate.max(1))
}

/// Normalises a dBFS level (`SPECTRUM_FLOOR_DB..=0`) to `0.0..=1.0`.
pub fn normalize_db(db: f32) -> f32 {
    ((db - SPECTRUM_FLOOR_DB) / -SPECTRUM_FLOOR_DB).clamp(0.0, 1.0)
}

/// Edges of the display bands in fractional bins, where bin `i` covers `i - 0.5 .. i + 0.5`.
/// Neighbours share an edge, so every bin's power is counted exactly once.
pub fn band_edges(bins: usize, sample_rate: u32) -> [f32; DISPLAY_BANDS + 1] {
    let nyquist = sample_rate.max(2) as f32 / 2.0;
    let bin_hz = nyquist / bins.saturating_sub(1).max(1) as f32;
    let max_hz = DISPLAY_MAX_HZ.min(nyquist);
    let min_hz = DISPLAY_MIN_HZ.min(max_hz * 0.5);
    let octaves = max_hz / min_hz;
    std::array::from_fn(|edge| min_hz * octaves.powf(edge as f32 / DISPLAY_BANDS as f32) / bin_hz)
}

/// Turns analyser magnitudes into display bands, one channel at a time.
///
/// A band is the power of its bins added up (a bin on an edge is split between its neighbours), so
/// its level does not depend on the FFT size and pink noise draws a flat line.
#[derive(Debug)]
pub struct DisplayBands {
    /// Bins and sample rate the edges were computed for.
    layout: (usize, u32),
    edges: [f32; DISPLAY_BANDS + 1],
}

impl Default for DisplayBands {
    fn default() -> Self {
        Self {
            layout: (0, 0),
            edges: [0.0; DISPLAY_BANDS + 1],
        }
    }
}

impl DisplayBands {
    /// Appends the bands of one channel with `bins` bins; `db_at` gives the level of a bin as the
    /// `spectrum` element reports it. With no more bins than display bands, every bin becomes a
    /// band of its own.
    pub fn append(
        &mut self,
        bins: usize,
        sample_rate: u32,
        db_at: impl Fn(usize) -> f32,
        out: &mut Vec<f32>,
    ) {
        if bins <= DISPLAY_BANDS {
            out.extend((0..bins).map(|bin| normalize_db(db_at(bin))));
            return;
        }
        if self.layout != (bins, sample_rate) {
            self.layout = (bins, sample_rate);
            self.edges = band_edges(bins, sample_rate);
        }
        out.extend(self.edges.array_windows().map(|&[from, to]| {
            // Bin 0 is the DC offset, never part of a band.
            let first = (from.round() as usize).max(1);
            let last = (to.round() as usize).min(bins - 1);
            let power: f32 = (first..=last)
                .map(|bin| {
                    let centre = bin as f32;
                    let share = (to.min(centre + 0.5) - from.max(centre - 0.5)).max(0.0);
                    share * 10.0f32.powf(db_at(bin) / 10.0)
                })
                .sum();
            normalize_db(10.0 * (power * ANALYSER_GAIN / WINDOW_ENBW_BINS).log10())
        }));
    }
}
