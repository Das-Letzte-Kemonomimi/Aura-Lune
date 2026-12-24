use audio_engine::spectrum::{
    BandBins, DISPLAY_BANDS, DISPLAY_MAX_HZ, Resolution, SPECTRUM_FLOOR_DB, band_edges,
    normalize_db, resolution_at,
};

const RATES: [u32; 6] = [22_050, 44_100, 48_000, 88_200, 96_000, 192_000];

/// The bands in dBFS for the power of each bin, given as (resolution, bin).
fn bands_db(rate: u32, power_at: impl Fn(Resolution, usize) -> f32) -> [f32; DISPLAY_BANDS] {
    let edges = band_edges(rate);
    std::array::from_fn(|band| {
        let resolution = resolution_at(edges[band]);
        let range = [edges[band], edges[band + 1]];
        let bins = BandBins::new(range, rate, resolution.fft_size(rate));
        let [level, _] = bins.levels(|bin| [power_at(resolution, bin), 0.0]);
        (1.0 - level) * SPECTRUM_FLOOR_DB
    })
}

fn bin_hz(resolution: Resolution, rate: u32) -> f32 {
    rate as f32 / resolution.fft_size(rate) as f32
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
        let (long, short) = (
            bin_hz(Resolution::Long, rate),
            bin_hz(Resolution::Short, rate),
        );
        assert!((5.0..6.0).contains(&long), "{rate}: {long}");
        assert!((21.0..24.0).contains(&short), "{rate}: {short}");
    }
}

#[test]
fn test_edges_rise_and_stay_in_range() {
    for rate in RATES {
        let edges = band_edges(rate);
        assert!(
            edges.is_sorted()
                && edges[DISPLAY_BANDS] <= DISPLAY_MAX_HZ.min(rate as f32 / 2.0) + 1.0,
            "{rate}"
        );
    }
}

#[test]
fn test_a_full_scale_sine_reads_zero_db_at_every_rate() {
    // One tone per FFT, away from the frequency where they meet.
    for (rate, hz) in RATES.into_iter().flat_map(|r| [(r, 100.0), (r, 2_000.0)]) {
        // The main lobe of the Hann window.
        let bands = bands_db(rate, |resolution, bin| {
            let tone = (hz / bin_hz(resolution, rate)).round() as usize;
            match bin.abs_diff(tone) {
                0 => 1.0,
                1 => 0.25,
                _ => 0.0,
            }
        });
        let total: f32 = bands
            .iter()
            .filter(|&&db| db > SPECTRUM_FLOOR_DB)
            .map(|db| 10.0f32.powf(db / 10.0))
            .sum();
        assert!(
            (10.0 * total.log10()).abs() < 0.1,
            "{rate}, {hz}: {bands:?}"
        );
    }
}

#[test]
fn test_pink_noise_is_flat() {
    for rate in RATES {
        let bands = bands_db(rate, |_, bin| 1e-3 / bin as f32);
        // The lowest bands are narrower than a bin.
        let (low, high) = bands[12..]
            .iter()
            .fold((f32::MAX, f32::MIN), |(l, h), &b| (l.min(b), h.max(b)));
        assert!(high - low < 1.0, "{rate}: {bands:?}");
    }
}

#[test]
fn test_dc_offset_is_ignored() {
    let bands = bands_db(96_000, |_, bin| if bin == 0 { 1.0 } else { 0.0 });
    assert!(bands.iter().all(|&db| db == SPECTRUM_FLOOR_DB), "{bands:?}");
}
