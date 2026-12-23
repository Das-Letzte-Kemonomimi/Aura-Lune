use audio_engine::spectrum::{
    DISPLAY_BANDS, SPECTRUM_FLOOR_DB, band_edges, band_levels, fft_size, normalize_db,
};

const RATES: [u32; 6] = [22_050, 44_100, 48_000, 88_200, 96_000, 192_000];

/// The bands in dBFS for the power of each bin.
fn bands_db(rate: u32, power_at: impl Fn(usize) -> f32) -> [f32; DISPLAY_BANDS] {
    band_levels(&band_edges(rate), fft_size(rate) / 2 + 1, power_at)
        .map(|level| (1.0 - level) * SPECTRUM_FLOOR_DB)
}

fn bin_hz(rate: u32) -> f32 {
    rate as f32 / fft_size(rate) as f32
}

#[test]
fn test_normalize_db_maps_floor_to_zero_and_full_scale_to_one() {
    assert_eq!(
        [SPECTRUM_FLOOR_DB, 0.0, -37.5].map(normalize_db),
        [0.0, 1.0, 0.5]
    );
    assert_eq!([-200.0, 12.0].map(normalize_db), [0.0, 1.0]);
}

#[test]
fn test_bins_are_equally_wide_at_every_rate() {
    for rate in RATES {
        assert!(
            (10.0..12.0).contains(&bin_hz(rate)),
            "{rate}: {}",
            bin_hz(rate)
        );
    }
}

#[test]
fn test_edges_rise_and_stay_in_range() {
    for rate in RATES {
        let edges = band_edges(rate);
        assert!(
            edges.is_sorted() && edges[DISPLAY_BANDS] <= (fft_size(rate) / 2 + 1) as f32,
            "{rate}"
        );
    }
}

#[test]
fn test_a_full_scale_sine_reads_zero_db_at_every_rate() {
    for rate in RATES {
        let tone = (1_000.0 / bin_hz(rate)).round() as usize;
        // The main lobe of the Hann window.
        let bands = bands_db(rate, |bin| match bin.abs_diff(tone) {
            0 => 1.0,
            1 => 0.25,
            _ => 0.0,
        });
        let total: f32 = bands
            .iter()
            .filter(|&&db| db > SPECTRUM_FLOOR_DB)
            .map(|db| 10.0f32.powf(db / 10.0))
            .sum();
        assert!((10.0 * total.log10()).abs() < 0.1, "{rate}: {bands:?}");
    }
}

#[test]
fn test_pink_noise_is_flat() {
    for rate in RATES {
        let bands = bands_db(rate, |bin| 1e-4 * 1_000.0 / (bin as f32 * bin_hz(rate)));
        // The lowest bands are narrower than a bin.
        let (low, high) = bands[20..]
            .iter()
            .fold((f32::MAX, f32::MIN), |(l, h), &b| (l.min(b), h.max(b)));
        assert!(high - low < 1.0, "{rate}: {bands:?}");
    }
}

#[test]
fn test_dc_offset_is_ignored() {
    let bands = bands_db(96_000, |bin| if bin == 0 { 1.0 } else { 0.0 });
    assert!(bands.iter().all(|&db| db == SPECTRUM_FLOOR_DB), "{bands:?}");
}
