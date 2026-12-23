use domain::audio_report::{ChannelLevels, GainSummary, StereoImage};

fn close(value: Option<f64>, expected: f64, tolerance: f64) {
    let value = value.expect("a value");
    assert!(
        (value - expected).abs() <= tolerance,
        "{value} is not {expected}"
    );
}

/// Reference figures of two real tracks, read from another player's report.
#[test]
fn gain_summary_matches_reference_reports() {
    let quiet = GainSummary::new(Some(-13.48), Some(-0.08), None);
    close(quiet.suggested_gain_db, -4.52, 0.005);
    close(quiet.headroom_db, -0.92, 0.005);
    close(quiet.after_suggested_dbtp, -4.60, 0.011);
    close(quiet.plr_db, 13.4, 0.05);
    assert_eq!(quiet.after_tag_dbtp, None);

    let loud = GainSummary::new(Some(-10.54), Some(0.33), Some(-7.0));
    close(loud.suggested_gain_db, -7.46, 0.005);
    close(loud.headroom_db, -1.33, 0.005);
    close(loud.after_suggested_dbtp, -7.13, 0.005);
    close(loud.after_tag_dbtp, -6.67, 0.005);
    close(loud.plr_db, 10.9, 0.05);
}

#[test]
fn side_mid_follows_from_correlation() {
    close(StereoImage::new(1.0, 1.0, -0.07).side_mid_db, 0.6, 0.02);
    close(StereoImage::new(1.0, 1.0, 0.76).side_mid_db, -8.7, 0.05);
}

#[test]
fn identical_and_one_sided_channels_have_no_infinite_values() {
    let mono = StereoImage::new(0.1, 0.1, 0.1);
    assert_eq!(mono.correlation, Some(1.0));
    assert_eq!(mono.balance_db, Some(0.0));
    assert_eq!(mono.side_mid_db, None);

    let left_only = StereoImage::new(0.1, 0.0, 0.0);
    assert_eq!(left_only.correlation, None);
    assert_eq!(left_only.balance_db, None);
    close(left_only.side_mid_db, 0.0, 1e-9);
}

#[test]
fn a_silent_channel_has_no_levels() {
    let silent = ChannelLevels::new(0.0, 0.0, None);
    assert_eq!(
        (silent.peak_db, silent.rms_db, silent.crest_db),
        (None, None, None)
    );
}
