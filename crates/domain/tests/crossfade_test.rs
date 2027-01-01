use domain::crossfade::{fade_in_gain, fade_out_gain, overlap};
use std::time::Duration;

fn equal_power_gains(progress: f64) -> (f64, f64) {
    (fade_out_gain(progress), fade_in_gain(progress))
}

fn secs(value: u64) -> Duration {
    Duration::from_secs(value)
}

#[test]
fn the_overlap_is_the_requested_time_when_both_tracks_are_long_enough() {
    assert_eq!(overlap(secs(3), secs(200), Some(secs(180))), secs(3));
    assert_eq!(overlap(secs(3), secs(200), None), secs(3));
}

#[test]
fn the_overlap_never_outlasts_what_is_left_of_the_current_track() {
    assert_eq!(overlap(secs(8), secs(2), Some(secs(180))), secs(2));
}

#[test]
fn a_short_next_track_fades_in_over_at_most_half_of_itself() {
    assert_eq!(overlap(secs(8), secs(200), Some(secs(6))), secs(3));
}

#[test]
fn equal_power_keeps_the_combined_loudness_constant() {
    for step in 0..=10 {
        let (out, incoming) = equal_power_gains(f64::from(step) / 10.0);
        assert!((out * out + incoming * incoming - 1.0).abs() < 1e-12);
    }
}

#[test]
fn the_gains_start_on_the_old_track_and_end_on_the_new_one() {
    let (out, incoming) = equal_power_gains(0.0);
    assert!((out - 1.0).abs() < 1e-12 && incoming.abs() < 1e-12);
    let (out, incoming) = equal_power_gains(1.0);
    assert!(out.abs() < 1e-12 && (incoming - 1.0).abs() < 1e-12);
    // Outside the overlap the gains stay at their end values.
    assert_eq!(equal_power_gains(-1.0), equal_power_gains(0.0));
    assert_eq!(equal_power_gains(2.0), equal_power_gains(1.0));
}
