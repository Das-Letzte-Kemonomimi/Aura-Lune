use audio_engine::spectrum::{
    ANALYSER_THRESHOLD_DB, DISPLAY_BANDS, DisplayBands, SPECTRUM_FLOOR_DB, SPECTRUM_INTERVAL,
    analyser_bands, band_edges, normalize_db, window_centre_secs,
};

const RATES: [u32; 6] = [22_050, 44_100, 48_000, 88_200, 96_000, 192_000];
/// What the `spectrum` element reports for the bins of a full-scale sine: the Hamming main lobe.
const SINE_PEAK_DB: f32 = -11.4;
const SINE_SIDE_DB: f32 = -11.4 - 7.36;

/// The bands of one channel, in dBFS.
fn bands_db(rate: u32, db: impl Fn(usize) -> f32) -> Vec<f32> {
    let mut out = Vec::new();
    DisplayBands::default().append(analyser_bands(rate) as usize, rate, db, &mut out);
    out.iter()
        .map(|level| (1.0 - level) * SPECTRUM_FLOOR_DB)
        .collect()
}

fn bin_hz(rate: u32) -> f32 {
    rate as f32 / 2.0 / (analyser_bands(rate) - 1) as f32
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
fn test_windows_overlap_at_every_rate() {
    for rate in RATES {
        let window = 2.0 * f64::from(analyser_bands(rate) - 1) / f64::from(rate);
        assert!(window > SPECTRUM_INTERVAL.as_secs_f64(), "{rate}: {window}");
    }
}

#[test]
fn test_edges_rise_and_stay_in_range() {
    for rate in RATES {
        let bins = analyser_bands(rate) as usize;
        let edges = band_edges(bins, rate);
        assert!(
            edges.is_sorted() && edges[DISPLAY_BANDS] <= bins as f32,
            "{rate}"
        );
    }
}

#[test]
fn test_a_full_scale_sine_reads_zero_db_at_every_rate() {
    for rate in RATES {
        let tone = (1_000.0 / bin_hz(rate)).round() as usize;
        let bands = bands_db(rate, |bin| match bin.abs_diff(tone) {
            0 => SINE_PEAK_DB,
            1 => SINE_SIDE_DB,
            _ => ANALYSER_THRESHOLD_DB as f32,
        });
        let total: f32 = bands.iter().map(|db| 10.0f32.powf(db / 10.0)).sum();
        assert!((10.0 * total.log10()).abs() < 0.2, "{rate}: {bands:?}");
    }
}

#[test]
fn test_pink_noise_is_flat() {
    for rate in RATES {
        let pink = |bin: usize| -40.0 - 10.0 * (bin.max(1) as f32 * bin_hz(rate) / 1_000.0).log10();
        let bands = bands_db(rate, pink);
        // The lowest bands are as narrow as a bin.
        let (low, high) = bands[6..]
            .iter()
            .fold((f32::MAX, f32::MIN), |(l, h), &b| (l.min(b), h.max(b)));
        assert!(high - low < 1.0, "{rate}: {bands:?}");
    }
}

#[test]
fn test_dc_offset_is_ignored() {
    let bands = bands_db(96_000, |bin| if bin == 0 { 0.0 } else { -120.0 });
    assert!(bands.iter().all(|&db| db == SPECTRUM_FLOOR_DB), "{bands:?}");
}

#[test]
fn test_few_bins_stay_and_channels_are_appended() {
    let mut bands = DisplayBands::default();
    let mut out = Vec::new();
    bands.append(3, 44_100, |bin| [0.0, -75.0, 0.0][bin], &mut out);
    assert_eq!(out, [1.0, 0.0, 1.0]);
    bands.append(2049, 44_100, |_| -120.0, &mut out);
    assert_eq!(out.len(), 3 + DISPLAY_BANDS);
}

#[test]
fn test_window_centre_is_measured_back_from_the_interval_end() {
    let centre = window_centre_secs(2049, 48_000, SPECTRUM_INTERVAL);
    assert!((centre - (0.05 - 2048.0 / 48_000.0)).abs() < 1e-9);
    assert!(window_centre_secs(4097, 44_100, SPECTRUM_INTERVAL) < 0.0);
}
