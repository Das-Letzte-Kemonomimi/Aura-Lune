//! Output device selection. Every track here is digital silence, so running this is inaudible.

use audio_engine::{write_wav_file, AudioEngine, PlayerEvent};
use domain::PlaybackState;
use std::path::PathBuf;
use std::time::{Duration, Instant};

const UNPLUGGED: &str = "alsa_output.auralune_test_not_connected";

/// A five second silent WAV file, removed when dropped.
struct SilentTrack(PathBuf);

impl SilentTrack {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("auralune_{name}_{}.wav", std::process::id()));
        write_wav_file(&path, &vec![0.0; 8_000 * 5], 8_000, 1).expect("write silent track");
        Self(path)
    }

    fn uri(&self) -> &str {
        self.0.to_str().expect("utf-8 temp path")
    }
}

impl Drop for SilentTrack {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn settle(engine: &AudioEngine) {
    for _ in 0..6 {
        std::thread::sleep(Duration::from_millis(50));
        for event in engine.poll_events() {
            assert!(
                !matches!(event, PlayerEvent::Error(_)),
                "playback failed: {event:?}"
            );
        }
    }
}

/// Waits until playback has left the start, failing on any playback error. Opening an audio
/// stream takes a variable time, often more than one `settle` on a busy CI runner.
fn wait_for_progress(engine: &AudioEngine) -> bool {
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        settle(engine);
        if engine.position().is_some_and(|p| p > Duration::ZERO) {
            return true;
        }
    }
    false
}

#[test]
fn test_output_choice_is_remembered_while_idle() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    assert_eq!(engine.preferred_output_device(), None);
    assert_eq!(engine.active_output_device(), None);
    if !engine.supports_output_selection() {
        return;
    }

    engine
        .set_output_device(Some(UNPLUGGED.to_string()))
        .expect("store a device while idle");
    assert_eq!(engine.preferred_output_device().as_deref(), Some(UNPLUGGED));

    engine.set_output_device(None).expect("back to the default");
    assert_eq!(engine.preferred_output_device(), None);
}

#[test]
fn test_unplugged_device_plays_through_the_default_and_keeps_the_choice() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    if !engine.supports_output_selection() {
        return;
    }
    let track = SilentTrack::new("unplugged_output");

    engine
        .set_output_device(Some(UNPLUGGED.to_string()))
        .expect("store a device while idle");
    engine.load_uri(track.uri()).expect("load");
    engine.play().expect("play");

    assert!(wait_for_progress(&engine), "playback never left the start");
    assert_eq!(engine.state(), PlaybackState::Playing);
    assert_eq!(engine.preferred_output_device().as_deref(), Some(UNPLUGGED));
}

#[test]
fn test_returning_to_the_default_keeps_a_paused_position() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    if !engine.supports_output_selection() {
        return;
    }
    let track = SilentTrack::new("paused_output");
    engine
        .set_output_device(Some(UNPLUGGED.to_string()))
        .expect("store a device while idle");
    engine.load_uri(track.uri()).expect("load");
    engine.seek(Duration::from_secs(2)).expect("seek");
    engine.play().expect("play");
    settle(&engine);
    engine.pause().expect("pause");
    settle(&engine);
    let before = engine.position().expect("position before");

    engine.set_output_device(None).expect("restart the output");
    settle(&engine);

    assert_eq!(engine.state(), PlaybackState::Paused);
    let after = engine.position().expect("position after");
    assert!(
        after.abs_diff(before) < Duration::from_millis(250),
        "position moved from {before:?} to {after:?}"
    );
}

#[test]
fn test_returning_to_the_default_keeps_playing_from_the_same_spot() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    if !engine.supports_output_selection() {
        return;
    }
    let track = SilentTrack::new("playing_output");
    engine
        .set_output_device(Some(UNPLUGGED.to_string()))
        .expect("store a device while idle");
    engine.load_uri(track.uri()).expect("load");
    engine.seek(Duration::from_secs(2)).expect("seek");
    engine.play().expect("play");
    settle(&engine);
    let before = engine.position().expect("position before");

    engine.set_output_device(None).expect("restart the output");
    settle(&engine);

    assert_eq!(engine.state(), PlaybackState::Playing);
    let after = engine.position().expect("position after");
    assert!(
        after >= before.saturating_sub(Duration::from_millis(100))
            && after < before + Duration::from_secs(1),
        "position jumped from {before:?} to {after:?}"
    );
}
