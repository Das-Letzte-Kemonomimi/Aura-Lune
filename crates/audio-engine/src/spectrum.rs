//! Turns GStreamer spectrum analyser (`spectrum`) data into visualisation bands.
//!
//! Pure functions (no GStreamer), tested in `tests/it/spectrum_test.rs`.

use std::time::Duration;

/// Lower bound of the visualisation's dynamic range (dBFS).
pub const SPECTRUM_FLOOR_DB: f32 = -75.0;
/// Number of bands per channel emitted to the UI.
pub const DISPLAY_BANDS: usize = 32;
/// Linear bands requested from the `spectrum` element (FFT size `2 * bands - 2` = 2046 points,
/// ~46 ms at 44.1 kHz, which fits inside one [`SPECTRUM_INTERVAL`]). Each bin is ~21.5 Hz wide,
/// so even the lowest of the 32 logarithmic display bands mostly get bins of their own
/// (with 64 bands one bin covered 0-344 Hz and swallowed the whole bass range).
pub const ANALYSER_BANDS: u32 = 1024;
/// Interval between `spectrum` analyser messages. Must match the playback ticker's
/// playing interval, so every tick has exactly one fresh frame to show.
pub const SPECTRUM_INTERVAL: Duration = Duration::from_millis(50);
/// Sample rate assumed when the analyser caps are not known yet.
pub const DEFAULT_SAMPLE_RATE: u32 = 44_100;
/// Lowest and highest edge (Hz) of the logarithmic display bands.
pub const DISPLAY_MIN_HZ: f32 = 30.0;
pub const DISPLAY_MAX_HZ: f32 = 20_000.0;

/// Normalises a dBFS level (`SPECTRUM_FLOOR_DB..=0`) to `0.0..=1.0`.
pub fn normalize_db(db: f32) -> f32 {
    ((db - SPECTRUM_FLOOR_DB) / -SPECTRUM_FLOOR_DB).clamp(0.0, 1.0)
}

/// Half-open bin range `[start, end)` of every display band for `bins` linear bins
/// covering `0..sample_rate / 2`. Band edges are spaced logarithmically from
/// [`DISPLAY_MIN_HZ`] to [`DISPLAY_MAX_HZ`] (clamped to Nyquist); every band gets at least one bin.
pub fn log_band_bin_ranges(bins: usize, sample_rate: u32) -> [(usize, usize); DISPLAY_BANDS] {
    let mut ranges = [(0usize, 1usize); DISPLAY_BANDS];
    if bins == 0 {
        return ranges;
    }
    let nyquist = sample_rate.max(2) as f32 / 2.0;
    let bin_hz = nyquist / bins as f32;
    let max_hz = DISPLAY_MAX_HZ.min(nyquist);
    let min_hz = DISPLAY_MIN_HZ.min(max_hz * 0.5);
    let ratio = (max_hz / min_hz).powf(1.0 / DISPLAY_BANDS as f32);
    let mut lo = min_hz;
    for range in &mut ranges {
        let hi = lo * ratio;
        let start = ((lo / bin_hz).floor() as usize).min(bins - 1);
        let end = ((hi / bin_hz).ceil() as usize).clamp(start + 1, bins);
        *range = (start, end);
        lo = hi;
    }
    ranges
}

/// Turns analyser magnitudes into display bands, one channel at a time.
///
/// Bins are grouped into [`DISPLAY_BANDS`] logarithmic perceptual bands (30 Hz sub-bass up to
/// 20 kHz air) using the analyser's real bin width. The bin ranges are kept until the number of
/// bins or the sample rate changes, and only the bins inside them are read.
#[derive(Debug, Default)]
pub struct DisplayBands {
    /// Bins and sample rate the ranges were computed for.
    layout: (usize, u32),
    ranges: [(usize, usize); DISPLAY_BANDS],
}

impl DisplayBands {
    /// Appends the bands of one channel with `bins` bins; `db_at` gives the level of a bin in dBFS.
    /// With no more bins than display bands, every bin becomes a band of its own.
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
            self.ranges = log_band_bin_ranges(bins, sample_rate);
        }
        out.extend(self.ranges.iter().map(|&(start, end)| {
            let (mut max, mut sum) = (0.0f32, 0.0f32);
            for bin in start..end {
                let level = normalize_db(db_at(bin));
                max = max.max(level);
                sum += level;
            }
            (max * 0.7 + sum / (end - start) as f32 * 0.3).clamp(0.0, 1.0)
        }));
    }
}
