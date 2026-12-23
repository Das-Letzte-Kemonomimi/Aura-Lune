//! Turns FFT bins into visualisation bands.
//!
//! Pure functions (no GStreamer), tested in `tests/it/spectrum_test.rs`.

/// Lower bound of the analyser scale (dBFS); quieter bands become 0.
pub const SPECTRUM_FLOOR_DB: f32 = -75.0;
/// Number of bands per channel emitted to the UI (`BAND_COUNT` in `src/utils/spectrumBands.ts`).
pub const DISPLAY_BANDS: usize = 64;
/// FFT length at 44.1 / 48 kHz; it grows with the sample rate, so a bin stays about 11 Hz wide.
const FFT_SIZE_AT_48K: u64 = 4096;
const MIN_FFT_SIZE: u64 = 1024;
const MAX_FFT_SIZE: u64 = 16_384;
/// Equivalent noise bandwidth of the Hann window in bins. Dividing a sum of bins by it makes both
/// a sine and noise read their true level.
const WINDOW_ENBW_BINS: f32 = 1.5;
/// Frequency range covered by the display bands (30 Hz sub-bass to 20 kHz air).
pub const DISPLAY_MIN_HZ: f32 = 30.0;
pub const DISPLAY_MAX_HZ: f32 = 20_000.0;

/// FFT length for a sample rate.
pub fn fft_size(sample_rate: u32) -> usize {
    (u64::from(sample_rate) * FFT_SIZE_AT_48K)
        .div_ceil(48_000)
        .next_power_of_two()
        .clamp(MIN_FFT_SIZE, MAX_FFT_SIZE) as usize
}

/// Normalises a dBFS level (`SPECTRUM_FLOOR_DB..=0`) to `0.0..=1.0`.
pub fn normalize_db(db: f32) -> f32 {
    ((db - SPECTRUM_FLOOR_DB) / -SPECTRUM_FLOOR_DB).clamp(0.0, 1.0)
}

/// Edges of the display bands in fractional bins, where bin `i` covers `i - 0.5 .. i + 0.5`.
/// Neighbours share an edge, so every bin's power is counted exactly once.
pub fn band_edges(sample_rate: u32) -> [f32; DISPLAY_BANDS + 1] {
    let nyquist = sample_rate.max(2) as f32 / 2.0;
    let bin_hz = nyquist / (fft_size(sample_rate) / 2) as f32;
    let max_hz = DISPLAY_MAX_HZ.min(nyquist);
    let min_hz = DISPLAY_MIN_HZ.min(max_hz * 0.5);
    let octaves = max_hz / min_hz;
    std::array::from_fn(|edge| min_hz * octaves.powf(edge as f32 / DISPLAY_BANDS as f32) / bin_hz)
}

/// The level (`0.0..=1.0`) of every band. `power_at` gives the power of a bin, scaled so that the
/// centre bin of a full-scale sine is 1.
///
/// A band is the power of its bins added up (a bin on an edge is split between its neighbours), so
/// its level does not depend on the FFT size and pink noise draws a flat line.
pub fn band_levels(
    edges: &[f32; DISPLAY_BANDS + 1],
    bins: usize,
    power_at: impl Fn(usize) -> f32,
) -> [f32; DISPLAY_BANDS] {
    std::array::from_fn(|band| {
        let (from, to) = (edges[band], edges[band + 1]);
        // Bin 0 is the DC offset, never part of a band.
        let first = (from.round() as usize).max(1);
        let last = (to.round() as usize).min(bins - 1);
        let power: f32 = (first..=last)
            .map(|bin| {
                let centre = bin as f32;
                let share = (to.min(centre + 0.5) - from.max(centre - 0.5)).max(0.0);
                share * power_at(bin)
            })
            .sum();
        normalize_db(10.0 * (power / WINDOW_ENBW_BINS).log10())
    })
}
