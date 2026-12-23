//! The user's volume and the fades are applied separately and must not disturb each other.

use audio_engine::AudioEngine;
use std::path::PathBuf;
use std::thread::sleep;
use std::time::{Duration, Instant};

const QUIET: f64 = 0.004;

fn fixture_uri() -> String {
    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/test_sine_440hz.wav")
        .canonicalize()
        .expect("fixture exists");
    audio_engine::uri::media_uri(fixture.to_str().unwrap())
}

fn playing_engine() -> AudioEngine {
    let engine = AudioEngine::new().expect("AudioEngine initialisation should succeed");
    engine.set_volume(0.0).expect("volume should be accepted");
    engine
        .load_uri(&fixture_uri())
        .expect("load should succeed");
    engine.play().expect("play should succeed");
    sleep(Duration::from_millis(200));
    engine
}

fn assert_settles_at(engine: &AudioEngine, expected: f64) {
    let deadline = Instant::now() + Duration::from_secs(2);
    while (engine.applied_volume() - expected).abs() > 1e-4 {
        assert!(
            Instant::now() < deadline,
            "applied {} instead of {expected}",
            engine.applied_volume()
        );
        sleep(Duration::from_millis(10));
    }
}

#[test]
fn test_applied_volume_follows_the_user_volume_including_boost() {
    let engine = AudioEngine::new().expect("AudioEngine initialisation should succeed");
    for volume in [0.3, 1.5, 0.0, 1.0] {
        engine
            .set_volume(volume)
            .expect("volume should be accepted");
        assert_settles_at(&engine, volume);
        assert!((engine.volume() - volume).abs() < f64::EPSILON);
    }
}

#[test]
fn test_volume_ramp_reaches_its_target_through_a_pause_fade() {
    let engine = playing_engine();
    engine
        .set_volume_smooth(QUIET + 0.01, Duration::from_millis(200))
        .expect("ramp should start");
    engine.pause_with_fade(true).expect("pause should succeed");
    assert_settles_at(&engine, QUIET + 0.01);
    engine.stop().ok();
}

#[test]
fn test_user_volume_survives_stop_and_play() {
    let engine = playing_engine();
    engine.set_volume(QUIET).expect("volume should be accepted");
    engine.stop().expect("stop should succeed");
    engine.play_with_fade(true).expect("play should succeed");
    assert_settles_at(&engine, QUIET);
    engine.stop().ok();
}

/// A new track closes the output for a moment. It must reopen at the user's volume, not at full level.
#[test]
fn test_user_volume_survives_a_track_change_and_an_output_restart() {
    let engine = playing_engine();
    engine.set_volume(QUIET).expect("volume should be accepted");
    engine
        .load_uri(&fixture_uri())
        .expect("load should succeed");
    assert!(engine.applied_volume() <= QUIET + 1e-4);
    engine.play_with_fade(true).expect("play should succeed");
    assert_settles_at(&engine, QUIET);

    if engine.supports_output_selection() {
        engine
            .set_output_device(None)
            .expect("restart should succeed");
        assert_settles_at(&engine, QUIET);
    }
    engine.stop().ok();
}

/// Creating the element needs no audio device, so this also runs where there is none.
#[cfg(target_os = "windows")]
#[test]
fn test_wasapi_applies_the_user_volume_after_its_buffer() {
    if std::env::var("AURALUNE_HEADLESS_AUDIO").as_deref() == Ok("1") {
        return;
    }
    let engine = AudioEngine::new().expect("AudioEngine initialisation should succeed");
    engine.set_volume(0.25).expect("volume should be accepted");
    assert!(engine.sink_applies_volume());
}
