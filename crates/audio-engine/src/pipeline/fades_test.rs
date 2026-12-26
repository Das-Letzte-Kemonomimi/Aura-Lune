use super::*;

#[test]
fn a_ramp_ends_at_full_progress_and_keeps_its_length() {
    let ramp = Ramp::new(Duration::from_millis(100), 10, 6..=100);
    assert_eq!(ramp.progress().count(), 10);
    assert_eq!(ramp.progress().last(), Some(1.0));
    assert_eq!(ramp.step, Duration::from_millis(10));
    assert_eq!(Ramp::new(Duration::ZERO, 10, 6..=100).progress().count(), 6);
}

#[test]
fn a_ramp_stops_when_its_step_says_so() {
    let mut seen = 0;
    let finished = MICRO_FADE.run(|_| {
        seen += 1;
        seen < 2
    });
    assert!(!finished);
    assert_eq!(seen, 2);
}

/// A paused output holds one buffer at the old volume, too little for PulseAudio to start on. The
/// silence after it has to be written like any other sound, or the output waits for it forever.
#[test]
fn a_paused_song_starts_at_volume_zero() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/test_sine_440hz.wav");
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine
        .load_uri(&crate::uri::media_uri(&path.to_string_lossy()))
        .expect("load");
    engine.pause().expect("pause");
    let pipeline = engine.inner.lock_safe().pipeline.clone();
    let (prerolled, state, _) = pipeline.state(gst::ClockTime::from_seconds(5));
    prerolled.expect("preroll");
    assert_eq!(state, gst::State::Paused);

    engine.volume_element.set_property("volume", 0.0f64);
    pipeline.set_state(gst::State::Playing).expect("play");

    let deadline = Instant::now() + Duration::from_secs(5);
    while engine.position().is_none_or(|p| p.is_zero()) {
        assert!(Instant::now() < deadline, "the output is stuck");
        std::thread::sleep(Duration::from_millis(5));
    }
}
