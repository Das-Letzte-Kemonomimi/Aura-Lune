//! ReplayGain "Off" must leave the samples alone, whatever tags the file carries.

mod common;

use common::*;
use domain::replaygain::{ReplayGainConfig, ReplayGainMode};

const AMPLITUDE: f32 = 0.4;
/// -12.04 dB is a quarter of the amplitude.
const TAG_GAIN_DB: f64 = -12.04;

fn config(mode: ReplayGainMode) -> ReplayGainConfig {
    ReplayGainConfig {
        mode,
        pre_amp_db: 0.0,
        fallback_gain_db: 0.0,
        prevent_clipping: false,
    }
}

/// Plays one tagged file in the `start` mode, switching to `later` half a second in if given,
/// and returns how loud its last second was.
fn closing_level(name: &str, start: ReplayGainMode, later: Option<ReplayGainMode>) -> f32 {
    let tones = Tones::new(name);
    let (engine, capture) = capturing_engine(0);
    engine.set_replaygain(config(start)).expect("ReplayGain");
    play_queue(
        &engine,
        vec![tones.flac_item("tagged", 440.0, AMPLITUDE, Some(TAG_GAIN_DB))],
    );
    if let Some(later) = later {
        run_until(&engine, reached(500));
        engine.set_replaygain(config(later)).expect("ReplayGain");
    }
    run_until(&engine, stopped);
    closing_peak(&timeline(&capture))
}

#[test]
fn off_ignores_the_gain_tag() {
    let level = closing_level("rg-off", ReplayGainMode::Off, None);
    assert!((level - AMPLITUDE).abs() < 0.02, "played at {level}");
}

#[test]
fn switching_it_on_during_a_track_applies_the_tag() {
    let level = closing_level(
        "rg-off-on",
        ReplayGainMode::Off,
        Some(ReplayGainMode::Track),
    );
    assert!((level - AMPLITUDE / 4.0).abs() < 0.02, "played at {level}");
}

#[test]
fn switching_it_off_during_a_track_removes_the_gain() {
    let level = closing_level(
        "rg-on-off",
        ReplayGainMode::Track,
        Some(ReplayGainMode::Off),
    );
    assert!((level - AMPLITUDE).abs() < 0.02, "played at {level}");
}
