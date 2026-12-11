use audio_engine::AudioEngine;
use std::path::PathBuf;
use std::thread::sleep;
use std::time::Duration;

#[test]
fn test_audio_engine_playback_and_dsp_modulation() {
    let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/test_sine_440hz.wav");

    assert!(
        fixture_path.exists(),
        "The test file should exist: {fixture_path:?}"
    );

    let engine = AudioEngine::new().expect("AudioEngine initialisation should succeed");
    let uri = format!("file://{}", fixture_path.canonicalize().unwrap().display());

    engine
        .load_uri(&uri)
        .expect("Loading the file should succeed");

    // Start playback
    engine.play().expect("Play should succeed");
    sleep(Duration::from_millis(150));

    // Modulate the DSP parameters on the fly
    engine
        .set_pitch_semitones(4.0)
        .expect("Changing the pitch to +4 semitones should succeed");
    assert_eq!(engine.dsp_params().pitch_semitones, 4.0);

    engine
        .set_tempo_ratio(1.25)
        .expect("Changing the tempo to 1.25x should succeed");
    assert_eq!(engine.dsp_params().tempo_ratio, 1.25);

    sleep(Duration::from_millis(150));

    // Check switching the DSP engine on the fly: SoundTouch <-> Rubber Band
    engine
        .set_dsp_engine(dsp_api::DspEngine::RubberBand)
        .expect("Switching to Rubber Band should succeed");
    assert_eq!(engine.dsp_params().engine, dsp_api::DspEngine::RubberBand);
    assert_eq!(engine.dsp_capabilities().name, "Rubber Band");

    sleep(Duration::from_millis(150));

    engine
        .set_dsp_engine(dsp_api::DspEngine::SoundTouch)
        .expect("Switching to SoundTouch should succeed");
    assert_eq!(engine.dsp_params().engine, dsp_api::DspEngine::SoundTouch);
    assert_eq!(engine.dsp_capabilities().name, "SoundTouch");

    sleep(Duration::from_millis(150));

    // Check switching to Bypass on the fly during active playback
    engine
        .set_dsp_engine(dsp_api::DspEngine::Bypass)
        .expect("Switching to Bypass on the fly should succeed");
    assert_eq!(engine.dsp_params().engine, dsp_api::DspEngine::Bypass);
    assert_eq!(engine.dsp_capabilities().name, "Direct Bypass (No DSP)");

    sleep(Duration::from_millis(150));

    // Check going back to RubberBand from Bypass on the fly
    engine
        .set_dsp_engine(dsp_api::DspEngine::RubberBand)
        .expect("Going back to Rubber Band on the fly should succeed");
    assert_eq!(engine.dsp_params().engine, dsp_api::DspEngine::RubberBand);

    // Check seeking
    let seek_result = engine.seek(Duration::from_millis(200));
    assert!(seek_result.is_ok(), "Seek should succeed");

    // Check bus polling
    let _events = engine.poll_events();

    // Pause and stop
    engine.pause().expect("Pause should succeed");
    engine.stop().expect("Stop should succeed");
}

#[test]
fn test_dsp_tempo_position_synchronization() {
    let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/test_sine_440hz.wav");

    let engine = AudioEngine::new().expect("Initialising AudioEngine");
    let uri = format!("file://{}", fixture_path.canonicalize().unwrap().display());

    engine.load_uri(&uri).expect("Loading the file");

    // Enable a DSP engine for the tempo sync test
    engine
        .set_dsp_engine(dsp_api::DspEngine::RubberBand)
        .expect("Enabling RubberBand");

    // Set the tempo to 0.50x (doubles the listening time)
    engine
        .set_tempo_ratio(0.50)
        .expect("Setting the tempo to 0.50x");

    engine.play().expect("Play");
    sleep(Duration::from_millis(300));

    let pos = engine.position();
    let dur = engine.duration();

    assert!(pos.is_some(), "The position should be available");
    assert!(dur.is_some(), "The duration should be available");

    let pos_ms = pos.unwrap().as_millis() as u64;
    let dur_ms = dur.unwrap().as_millis() as u64;

    // At 0.50x tempo after 300 ms of real time, the position in the source track
    // should be about 150 ms (+- buffering) and must not run past the track length.
    assert!(
        pos_ms <= dur_ms,
        "Position {pos_ms} ms must not exceed the track length {dur_ms} ms"
    );
    // Scaling: at a slowed tempo (0.50x) the track position must not run ahead of real time
    assert!(
        pos_ms <= 260,
        "The position ({pos_ms}ms) at 0.50x tempo should be proportionally smaller than wall-clock time (300ms)"
    );

    // Check seeking while slowed down
    engine
        .seek(Duration::from_millis(500))
        .expect("Seek do 500ms");
    sleep(Duration::from_millis(50));
    let seek_pos = engine
        .position()
        .expect("Position after the seek")
        .as_millis() as u64;
    assert!(
        (480..=650).contains(&seek_pos),
        "The position after seeking to 500ms should be about 500ms, but is {seek_pos}"
    );

    // Check an on-the-fly tempo change (no position jump)
    engine
        .set_tempo_ratio(1.50)
        .expect("Changing the tempo on the fly to 1.50x");
    let after_change_pos = engine
        .position()
        .expect("Position after the tempo change")
        .as_millis() as u64;
    assert!(
        (after_change_pos as i64 - seek_pos as i64).abs() < 100,
        "The position must not jump after an on-the-fly tempo change: before={seek_pos}, after={after_change_pos}"
    );

    engine.stop().expect("Stop");
}

#[test]
fn test_audio_engine_seek_with_fade() {
    let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/test_sine_440hz.wav");

    let engine = AudioEngine::new().expect("Initialising AudioEngine");
    let uri = format!("file://{}", fixture_path.canonicalize().unwrap().display());
    engine.load_uri(&uri).expect("Loading the file");

    engine.set_volume(0.85).expect("Setting the volume");
    assert!((engine.volume() - 0.85).abs() < 1e-4);

    engine.play().expect("Play");
    sleep(Duration::from_millis(100));

    // Seek with the smooth fade enabled (fade: true)
    engine
        .seek_with_fade(Duration::from_millis(200), true)
        .expect("seek_with_fade (fade: true) succeeded");
    // Afterwards the user's volume must still be 0.85
    assert!((engine.volume() - 0.85).abs() < 1e-4);

    // Seek with the fade disabled (fade: false)
    engine
        .seek_with_fade(Duration::from_millis(400), false)
        .expect("seek_with_fade (fade: false) succeeded");
    assert!((engine.volume() - 0.85).abs() < 1e-4);

    engine.stop().expect("Stop");
}

#[test]
fn test_dsp_bypass_preserves_custom_parameters_on_return() {
    let engine = AudioEngine::new().expect("Initialising AudioEngine");

    // 1. Set the parameters in the RubberBand engine
    engine
        .set_dsp_engine(dsp_api::DspEngine::RubberBand)
        .expect("Switching to RubberBand");
    engine
        .set_pitch_semitones(3.5)
        .expect("Setting pitch to +3.5");
    engine
        .set_tempo_ratio(1.20)
        .expect("Setting tempo to 1.20x");
    engine.set_rate_ratio(1.05).expect("Setting rate to 1.05x");

    assert_eq!(engine.dsp_params().pitch_semitones, 3.5);
    assert_eq!(engine.dsp_params().tempo_ratio, 1.20);
    assert_eq!(engine.dsp_params().rate_ratio, 1.05);

    // 2. Switch to the output without DSP (Bypass / Direct)
    engine
        .set_dsp_engine(dsp_api::DspEngine::Bypass)
        .expect("Switching to Bypass");
    assert_eq!(engine.dsp_params().engine, dsp_api::DspEngine::Bypass);

    // 3. Back to RubberBand: the values must be intact
    engine
        .set_dsp_engine(dsp_api::DspEngine::RubberBand)
        .expect("Back to RubberBand");
    assert_eq!(engine.dsp_params().engine, dsp_api::DspEngine::RubberBand);
    assert_eq!(engine.dsp_params().pitch_semitones, 3.5);
    assert_eq!(engine.dsp_params().tempo_ratio, 1.20);
    assert_eq!(engine.dsp_params().rate_ratio, 1.05);

    // 4. Switch to SoundTouch: the values must be kept as well
    engine
        .set_dsp_engine(dsp_api::DspEngine::SoundTouch)
        .expect("Switching to SoundTouch");
    assert_eq!(engine.dsp_params().engine, dsp_api::DspEngine::SoundTouch);
    assert_eq!(engine.dsp_params().pitch_semitones, 3.5);
    assert_eq!(engine.dsp_params().tempo_ratio, 1.20);
    assert_eq!(engine.dsp_params().rate_ratio, 1.05);
}

#[test]
fn test_reverb_unlinked_when_disabled_and_live_toggle_during_playback() {
    gstreamer::init().unwrap();
    if gstreamer::ElementFactory::find("freeverb").is_none() {
        eprintln!("freeverb plugin missing, skipping live toggle test");
        return;
    }

    let engine = AudioEngine::new().expect("Initialising AudioEngine");
    assert!(
        !engine.is_reverb_linked(),
        "freeverb must stay unlinked on startup when reverb is disabled"
    );

    // Toggling while idle links and unlinks freeverb cleanly.
    engine.set_reverb_params(true, 0.75, 0.35, 1.0, 0.40);
    assert!(engine.is_reverb_linked());
    engine.set_reverb_params(false, 0.75, 0.35, 1.0, 0.0);
    assert!(!engine.is_reverb_linked());

    // Live toggle while playing keeps the stream advancing without stalling.
    let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/test_sine_440hz.wav");
    let uri = audio_engine::uri::media_uri(&fixture_path.canonicalize().unwrap().to_string_lossy());
    engine.load_uri(&uri).unwrap();
    engine.play().unwrap();

    let mut started = false;
    for _ in 0..50 {
        if engine
            .position()
            .is_some_and(|p| p > Duration::from_millis(80))
        {
            started = true;
            break;
        }
        sleep(Duration::from_millis(25));
    }
    assert!(started, "playback must start before reverb toggle");
    assert!(!engine.is_reverb_linked());

    engine.set_reverb_params(true, 0.8, 0.3, 1.0, 0.45);
    assert!(engine.is_reverb_linked());
    let pos_after_enable = engine.position().unwrap_or_default();
    sleep(Duration::from_millis(150));
    let pos_while_reverb_on = engine.position().unwrap_or_default();
    assert!(
        pos_while_reverb_on > pos_after_enable,
        "playback must advance with reverb enabled ({pos_while_reverb_on:?} <= {pos_after_enable:?})"
    );

    engine.set_reverb_params(false, 0.5, 0.2, 1.0, 0.0);
    assert!(!engine.is_reverb_linked());
    let pos_after_disable = engine.position().unwrap_or_default();
    sleep(Duration::from_millis(150));
    let pos_while_reverb_off = engine.position().unwrap_or_default();
    assert!(
        pos_while_reverb_off > pos_after_disable,
        "playback must advance after unlinking reverb ({pos_while_reverb_off:?} <= {pos_after_disable:?})"
    );

    engine.stop().unwrap();
}

#[test]
fn test_smart_replaygain_auto_mode() {
    use domain::replaygain::{ReplayGainConfig, ReplayGainMode};

    let engine = AudioEngine::new().expect("Initialising AudioEngine");

    // Album mode first: Auto must not inherit its album mode.
    engine
        .set_replaygain(ReplayGainConfig {
            mode: ReplayGainMode::Album,
            pre_amp_db: 0.0,
            fallback_gain_db: 0.0,
            prevent_clipping: true,
        })
        .expect("Setting ReplayGain Album");
    assert!(engine.replaygain_album_mode());

    let auto_cfg = ReplayGainConfig {
        mode: ReplayGainMode::Auto,
        pre_amp_db: 2.5,
        fallback_gain_db: -4.0,
        prevent_clipping: true,
    };

    engine
        .set_replaygain(auto_cfg)
        .expect("Setting ReplayGain Auto");
    assert_eq!(engine.replaygain_config().mode, ReplayGainMode::Auto);
    assert_eq!(engine.replaygain_config().pre_amp_db, 2.5);
    assert_eq!(engine.replaygain_config().fallback_gain_db, -4.0);
    assert!(engine.replaygain_config().prevent_clipping);

    // Auto starts with Track Gain even if Album mode was active before.
    assert!(!engine.replaygain_album_mode());

    // Dynamic adaptation: the same album without shuffle -> Album Gain
    engine.apply_auto_replaygain(true, false);
    assert!(engine.replaygain_album_mode());

    // Another album or shuffle -> Track Gain
    engine.apply_auto_replaygain(false, false);
    assert!(!engine.replaygain_album_mode());
    engine.apply_auto_replaygain(true, true);
    assert!(!engine.replaygain_album_mode());
}

#[test]
fn test_loop_mode_queue_single_track_eos_replays() {
    let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/test_sine_440hz.wav");

    let engine = AudioEngine::new().expect("Initialising AudioEngine");
    let uri = format!("file://{}", fixture_path.canonicalize().unwrap().display());

    engine.load_uri(&uri).expect("load_uri");
    engine.set_loop_mode(domain::queue::LoopMode::Queue);
    assert_eq!(engine.loop_mode(), domain::queue::LoopMode::Queue);

    engine.play().expect("play");

    // Wait for preroll and the duration
    let mut duration = None;
    for _ in 0..20 {
        sleep(Duration::from_millis(50));
        let _ = engine.poll_events();
        if let Some(d) = engine.duration() {
            if d > Duration::ZERO {
                duration = Some(d);
                break;
            }
        }
    }
    let dur = duration.expect("The file duration should be available");

    // Seek to 300ms before the end of the track
    let target = dur.saturating_sub(Duration::from_millis(300));
    engine.seek(target).expect("seek near end");

    // Wait for the repeat. It is joined gaplessly when the next pass is ready in time, and
    // restarts after an end of stream when it is not: both report `TrackLooped`.
    let mut looped = false;
    for _ in 0..40 {
        sleep(Duration::from_millis(50));
        let events = engine.poll_events();
        if events.contains(&audio_engine::PlayerEvent::TrackLooped) {
            looped = true;
            break;
        }
    }
    assert!(looped, "Expected the track to repeat");

    assert_eq!(
        engine.state(),
        domain::PlaybackState::Playing,
        "The state after repeating a single track in Queue mode should be Playing"
    );

    let pos = engine.position().unwrap_or(Duration::ZERO);
    assert!(
        pos < Duration::from_millis(1000),
        "The position should restart from the beginning, but is {pos:?}"
    );

    engine.stop().expect("stop");
}

#[test]
fn test_crossfade_duration_defaults_and_clamps() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    assert_eq!(engine.crossfade_duration_ms(), 1500);

    engine.set_crossfade_duration_ms(15000);
    assert_eq!(engine.crossfade_duration_ms(), 8000);
}

/// Going from Bypass into DSP processing doesn't seek, but the position must keep rising smoothly:
/// no jump back / to the start and no skip forward after changing the engine and tempo.
#[test]
fn test_bypass_to_dsp_switch_keeps_position_continuous() {
    let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/Skrzydła Białe.flac");
    assert!(fixture_path.exists(), "The test file should exist");

    let engine = AudioEngine::new().expect("Initialising AudioEngine");
    let uri = audio_engine::uri::media_uri(fixture_path.to_str().unwrap());
    engine.load_uri(&uri).expect("Loading the file");
    engine.play().expect("Play");
    engine.seek(Duration::from_secs(5)).expect("Seek to 5 s");
    sleep(Duration::from_millis(500));

    let before = engine.position().expect("Position before the switch");

    engine
        .set_dsp_engine(dsp_api::DspEngine::RubberBand)
        .expect("Entering RubberBand from Bypass");
    engine.set_tempo_ratio(1.5).expect("Tempo 1.5x");
    sleep(Duration::from_millis(800));

    let after = engine.position().expect("Position after the switch");

    assert!(
        after >= before,
        "The position must not go back after the switch: {before:?} -> {after:?}"
    );
    // 0.8 s of clock * 1.5 + headroom for buffers/rebase; a jump of several seconds would mean a timeline bug.
    assert!(
        after - before < Duration::from_millis(2500),
        "The position skipped forward: {before:?} -> {after:?}"
    );
}

#[test]
fn test_pause_and_volume_interrupt_fade_in_cleanly() {
    let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/Skrzydła Białe.flac");
    assert!(fixture_path.exists());

    let engine = AudioEngine::new().expect("AudioEngine init");
    let uri = audio_engine::uri::media_uri(fixture_path.to_str().unwrap());
    engine.load_uri(&uri).expect("load fixture");
    engine.set_volume(0.8).expect("set initial volume");

    // Start a long fade-in, then immediately interrupt with set_volume and pause_with_fade.
    engine
        .play_with_fade_duration(Duration::from_millis(600))
        .expect("start fade-in");
    sleep(Duration::from_millis(30));
    engine.set_volume(0.45).expect("override volume mid-fade");
    engine.pause_with_fade(true).expect("pause mid-fade");

    // Even after the original fade-in thread wakes/exits, user volume 0.45 and Paused state remain intact.
    sleep(Duration::from_millis(250));
    assert_eq!(engine.state(), domain::PlaybackState::Paused);
    assert!((engine.volume() - 0.45).abs() < 0.01);
    let _ = engine.stop();
}

#[test]
fn test_eos_emits_error_and_advances_past_missing_item() {
    let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/test_sine_440hz.wav");
    let valid_uri = audio_engine::uri::media_uri(fixture_path.to_str().unwrap());

    let engine = AudioEngine::new().expect("AudioEngine init");
    let items = vec![
        domain::queue::QueueItem {
            id: "q-1".to_string(),
            track_id: Some(1),
            uri: valid_uri.clone(),
            title: "First".to_string(),
            artist: "Test".to_string(),
            album: None,
            duration_ms: 1000,
        },
        domain::queue::QueueItem {
            id: "q-bad".to_string(),
            track_id: Some(2),
            uri: "file:///nonexistent/auralune_missing_track.flac".to_string(),
            title: "Missing Track".to_string(),
            artist: "Test".to_string(),
            album: None,
            duration_ms: 1000,
        },
        domain::queue::QueueItem {
            id: "q-good".to_string(),
            track_id: Some(3),
            uri: valid_uri,
            title: "Recovered Track".to_string(),
            artist: "Test".to_string(),
            album: None,
            duration_ms: 1000,
        },
    ];
    engine.set_queue(items, Some(0)).expect("set_queue");

    let mut dur = None;
    for _ in 0..20 {
        sleep(Duration::from_millis(40));
        let _ = engine.poll_events();
        if let Some(d) = engine.duration().filter(|d| *d > Duration::ZERO) {
            dur = Some(d);
            break;
        }
    }
    let dur = dur.expect("duration available");
    engine
        .seek(dur.saturating_sub(Duration::from_millis(250)))
        .expect("seek near end");

    let mut saw_error = false;
    let mut recovered = false;
    for _ in 0..50 {
        sleep(Duration::from_millis(40));
        for ev in engine.poll_events() {
            if let audio_engine::PlayerEvent::Error(msg) = ev {
                if msg.contains("Missing Track") {
                    saw_error = true;
                }
            }
        }
        if engine
            .current_queue_item()
            .is_some_and(|it| it.id == "q-good")
        {
            recovered = true;
            break;
        }
    }
    assert!(saw_error, "expected PlayerEvent::Error for broken EOS item");
    assert!(
        recovered,
        "expected queue to skip broken item and advance to q-good"
    );
    let _ = engine.stop();
}
