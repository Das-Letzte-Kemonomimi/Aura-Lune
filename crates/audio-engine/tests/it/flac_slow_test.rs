use audio_engine::AudioEngine;
use std::path::PathBuf;
use std::thread::sleep;
use std::time::Duration;

#[test]
fn test_switch_to_bypass_during_active_playback() {
    let _ = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::DEBUG)
        .try_init();

    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf();

    let flac_path = if root.join("tests/fixtures/Skrzydła Białe.flac").exists() {
        root.join("tests/fixtures/Skrzydła Białe.flac")
    } else {
        root.join("tests/fixtures/08. Omnia Sol Temperat.flac")
    };
    if !flac_path.exists() {
        return;
    }

    let engine = AudioEngine::new().expect("Initialising AudioEngine");
    let flac_uri = format!("file://{}", flac_path.canonicalize().unwrap().display());
    engine.load_uri(&flac_uri).expect("Loading the FLAC");

    engine.play().expect("Play FLAC");
    sleep(Duration::from_millis(300));

    // Check the state
    assert_eq!(engine.state(), domain::PlaybackState::Playing);

    // Switch to Bypass while playing
    engine
        .set_dsp_engine(dsp_api::DspEngine::Bypass)
        .expect("Switching to Bypass");
    assert_eq!(engine.dsp_params().engine, dsp_api::DspEngine::Bypass);

    for _ in 0..10 {
        sleep(Duration::from_millis(50));
        let _pos = engine.position();
    }

    // Switch back to RubberBand
    engine
        .set_dsp_engine(dsp_api::DspEngine::RubberBand)
        .expect("Switching to RubberBand");
    assert_eq!(engine.dsp_params().engine, dsp_api::DspEngine::RubberBand);

    for _ in 0..10 {
        sleep(Duration::from_millis(50));
        let _pos = engine.position();
    }

    engine.stop().expect("Stop");
}
