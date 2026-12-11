use domain::replaygain::{ReplayGainConfig, MAX_KNOWN_GAIN_DB};

#[test]
fn a_measured_track_gain_never_boosts_or_cuts_by_more_than_24_db() {
    assert_eq!(MAX_KNOWN_GAIN_DB, 24.0);
    let config = ReplayGainConfig::default();

    let loud_boost = config.rgvolume_params_for_known_gain(50.0, None);
    let deep_cut = config.rgvolume_params_for_known_gain(-50.0, None);

    let total = |p: domain::replaygain::RgVolumeParams| p.pre_amp_db + p.fallback_gain_db;
    assert!(
        total(loud_boost) <= MAX_KNOWN_GAIN_DB + 1e-9,
        "{loud_boost:?}"
    );
    assert!(total(deep_cut) >= -MAX_KNOWN_GAIN_DB - 1e-9, "{deep_cut:?}");
    assert!(loud_boost.headroom_db <= MAX_KNOWN_GAIN_DB + 1e-9);
}

#[test]
fn a_gain_inside_the_range_is_not_changed() {
    let config = ReplayGainConfig::default();
    let params = config.rgvolume_params_for_known_gain(-7.5, None);
    assert!(
        (params.fallback_gain_db - (-7.5)).abs() < 1e-9,
        "{params:?}"
    );
}
