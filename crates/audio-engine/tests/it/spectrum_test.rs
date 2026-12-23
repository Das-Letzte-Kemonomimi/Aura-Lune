use audio_engine::spectrum::{
    log_band_bin_ranges, normalize_db, DisplayBands, ANALYSER_BANDS, DEFAULT_SAMPLE_RATE,
    DISPLAY_BANDS, SPECTRUM_FLOOR_DB,
};

const BINS: usize = ANALYSER_BANDS as usize;
const RATE: u32 = DEFAULT_SAMPLE_RATE;

/// The bands of one channel whose bins have these levels (0 = floor, 1 = full scale).
fn bands_of(levels: &[f32]) -> Vec<f32> {
    let mut out = Vec::new();
    let db = |bin: usize| SPECTRUM_FLOOR_DB * (1.0 - levels[bin]);
    DisplayBands::default().append(levels.len(), RATE, db, &mut out);
    out
}

#[test]
fn test_normalize_db_maps_floor_to_zero_and_full_scale_to_one() {
    assert_eq!(
        [SPECTRUM_FLOOR_DB, 0.0, -37.5].map(normalize_db),
        [0.0, 1.0, 0.5]
    );
    assert_eq!(
        [-200.0, 12.0].map(normalize_db),
        [0.0, 1.0],
        "out-of-range values are clamped"
    );
}

#[test]
fn test_full_fft_is_pooled_to_display_bands_in_range() {
    let raw: Vec<f32> = (0..BINS).map(|i| i as f32 / (BINS - 1) as f32).collect();
    let bands = bands_of(&raw);
    assert_eq!(bands.len(), DISPLAY_BANDS);
    assert!(bands.iter().all(|b| (0.0..=1.0).contains(b)));
    assert!(
        bands.windows(2).all(|w| w[1] >= w[0]),
        "rising input → rising bands"
    );
}

#[test]
fn test_band_ranges_are_ordered_non_empty_and_in_bounds() {
    for (bins, rate) in [
        (BINS, 44_100),
        (BINS, 48_000),
        (BINS, 96_000),
        (64, 44_100),
        (17, 8_000),
    ] {
        let ranges = log_band_bin_ranges(bins, rate);
        for &(s, e) in &ranges {
            assert!(
                s < e && e <= bins,
                "bins={bins} rate={rate} range=({s},{e})"
            );
        }
        assert!(
            ranges
                .windows(2)
                .all(|w| w[1].0 >= w[0].0 && w[1].1 >= w[0].1),
            "bins={bins} rate={rate}: ranges must move upwards"
        );
    }
}

#[test]
fn test_bass_is_resolved_into_several_bars() {
    // The old 64-band analyser put 0-344 Hz into a single bin. With 1024 bands a
    // 100 Hz kick and a 250 Hz bass line must light different bars.
    let bin_hz = (RATE as f32 / 2.0) / BINS as f32;
    let tone = |hz: f32| {
        let mut raw = vec![0.0f32; BINS];
        raw[(hz / bin_hz) as usize] = 1.0;
        let bands = bands_of(&raw);
        bands
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .map(|(i, _)| i)
            .unwrap()
    };
    let (kick, bass, mid, air) = (tone(100.0), tone(250.0), tone(1_000.0), tone(15_000.0));
    assert!(
        kick < bass && bass < mid && mid < air,
        "{kick} {bass} {mid} {air}"
    );
    assert!(
        bass < DISPLAY_BANDS / 2,
        "250 Hz must sit in the lower half of the bars, got {bass}"
    );
}

#[test]
fn test_pooling_partial_spectra_never_panics() {
    for len in DISPLAY_BANDS..DISPLAY_BANDS * 5 {
        let raw = vec![0.5f32; len];
        assert_eq!(bands_of(&raw).len(), DISPLAY_BANDS, "len={len}");
    }
    assert_eq!(bands_of(&[1.0, 0.0, 1.0]), [1.0, 0.0, 1.0], "few bins stay");
}

#[test]
fn test_channels_are_appended_and_a_new_format_replaces_the_layout() {
    let mut bands = DisplayBands::default();
    let mut out = Vec::new();
    bands.append(BINS, RATE, |_| 0.0, &mut out);
    bands.append(BINS, RATE, |_| SPECTRUM_FLOOR_DB, &mut out);
    assert_eq!(out.len(), 2 * DISPLAY_BANDS);
    assert!(out[..DISPLAY_BANDS].iter().all(|&b| b == 1.0));
    assert!(out[DISPLAY_BANDS..].iter().all(|&b| b == 0.0));

    // A tone at bin 100 moves to a higher band when every bin covers twice the range.
    let loudest = |out: &[f32]| {
        (0..out.len())
            .max_by(|&a, &b| out[a].total_cmp(&out[b]))
            .unwrap()
    };
    let tone = |bin: usize| if bin == 100 { 0.0 } else { SPECTRUM_FLOOR_DB };
    let (mut at_44, mut at_88) = (Vec::new(), Vec::new());
    bands.append(BINS, 44_100, tone, &mut at_44);
    bands.append(BINS, 88_200, tone, &mut at_88);
    assert!(loudest(&at_88) > loudest(&at_44));
}

#[test]
fn test_display_bands_cover_the_audible_range_at_44k() {
    let ranges = log_band_bin_ranges(BINS, RATE);
    let bin_hz = (RATE as f32 / 2.0) / BINS as f32;
    assert!(
        ranges.windows(2).all(|w| w[1].0 >= w[0].0),
        "starts never decrease"
    );
    let (_, last_end) = ranges[DISPLAY_BANDS - 1];
    assert!(
        last_end as f32 * bin_hz >= 19_900.0,
        "the top band reaches 20 kHz, ends at {} Hz",
        last_end as f32 * bin_hz
    );
    let distinct_starts = ranges.windows(2).filter(|w| w[1].0 != w[0].0).count();
    assert!(
        distinct_starts >= DISPLAY_BANDS - 4,
        "only the lowest bands may share a bin, distinct={distinct_starts}"
    );
}
