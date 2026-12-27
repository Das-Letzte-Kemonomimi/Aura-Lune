use crate::common::{Tones, capturing_engine, reached, run_until, stopped};
use audio_engine::{AudioEngine, AudioEngineError, ResolvedSourceUri};
use domain::QueueItem;
use dsp_api::{DspEngine, DspParams};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

#[test]
fn test_restore_queue_empty_or_none_and_play() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.restore_queue(vec![], None);

    // play_with_fade on empty queue should safely return Ok without starting empty pipeline
    let res = engine.play_with_fade(true);
    assert!(res.is_ok());
    assert_eq!(engine.state(), domain::PlaybackState::Stopped);
    assert_eq!(engine.current_uri(), None);

    // seek on uninitialized pipeline should safely remember position without glib::BoolError
    let seek_res = engine.seek(Duration::from_millis(1500));
    assert!(seek_res.is_ok());
    assert_eq!(engine.position(), Some(Duration::from_millis(1500)));
}

#[test]
fn test_restore_track_and_play_starts_cleanly() {
    let engine = AudioEngine::new().expect("AudioEngine init");

    let fixture_path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/test_sine_440hz.wav");

    let item = QueueItem {
        id: "restored-track".to_string(),
        track_id: Some(1),
        uri: fixture_path.to_str().unwrap().to_string(),
        title: "Test Sine 440Hz".to_string(),
        artist: "Test Artist".to_string(),
        album: None,
        duration_ms: 1000,
    };

    engine.set_active_item(item.clone());
    let load_res = engine.load_uri(&item.uri);
    assert!(load_res.is_ok());

    let resume_pos = Duration::from_millis(400);
    let seek_res = engine.seek(resume_pos);
    assert!(seek_res.is_ok());

    let play_res = engine.play_with_fade(true);
    assert!(play_res.is_ok());
    assert_eq!(engine.state(), domain::PlaybackState::Playing);

    // Position must stay at or past the restored seek target immediately on start and after preroll,
    // never resetting to 0:00/0:01.
    let immediate_pos = engine.position().expect("position after play_with_fade");
    assert!(
        immediate_pos >= resume_pos,
        "immediate position {immediate_pos:?} dropped below resume target {resume_pos:?}"
    );
    std::thread::sleep(Duration::from_millis(80));
    let settled_pos = engine.position().expect("position after playback settles");
    assert!(
        settled_pos >= resume_pos,
        "settled position {settled_pos:?} dropped below resume target {resume_pos:?}"
    );
    let _ = engine.stop();
}

#[test]
fn test_set_queue_with_position_and_append_and_play_seek_silently() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    let fixture_path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/Skrzydła Białe.flac");
    assert!(fixture_path.exists());

    let mk = |id: &str| QueueItem {
        id: id.to_string(),
        track_id: Some(1),
        uri: audio_engine::uri::media_uri(fixture_path.to_str().unwrap()),
        title: format!("Track {id}"),
        artist: "Test Artist".to_string(),
        album: None,
        duration_ms: 10_000,
    };

    let target = Duration::from_secs(4);
    let active = engine
        .set_queue_with_position(vec![mk("a")], Some(0), Some(target))
        .expect("set_queue_with_position")
        .expect("active item");
    assert_eq!(active.id, "a");
    let pos = engine.position().expect("position");
    assert!(
        pos >= target,
        "set_queue_with_position jumped to {pos:?} instead of {target:?}"
    );

    let target2 = Duration::from_secs(6);
    let appended = engine
        .append_and_play(vec![mk("b"), mk("c")], 1, Some(target2))
        .expect("append_and_play")
        .expect("appended item");
    assert_eq!(appended.id, "c");
    assert_eq!(engine.queue().items.len(), 3);
    assert_eq!(engine.queue().current_index, Some(2));
    let pos2 = engine.position().expect("position after append_and_play");
    assert!(
        pos2 >= target2,
        "append_and_play jumped to {pos2:?} instead of {target2:?}"
    );
    let _ = engine.stop();
}

#[test]
fn test_stop_after_current_eos_resets_position_to_zero() {
    let (engine, _capture) = capturing_engine(0);
    let fixture_path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/test_sine_440hz.wav");
    let uri = audio_engine::uri::media_uri(fixture_path.to_str().unwrap());
    engine.load_uri(&uri).expect("load fixture");
    engine.play().expect("play");
    engine.set_stop_after_current(true);

    let mut events = run_until(&engine, |e| {
        e.duration().is_some_and(|d| d > Duration::ZERO)
    });
    let dur = engine.duration().expect("duration available");
    engine
        .seek(dur.saturating_sub(Duration::from_millis(250)))
        .expect("seek near end");

    events.extend(run_until(&engine, stopped));
    assert!(
        events.contains(&audio_engine::PlayerEvent::Eos),
        "expected EOS, got events: {events:?}"
    );
    assert_eq!(engine.state(), domain::PlaybackState::Stopped);
    assert_eq!(
        engine.position(),
        Some(Duration::ZERO),
        "stop_after_current EOS must reset timeline position to zero"
    );
}

fn sine_item(id: &str) -> QueueItem {
    let fixture_path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/test_sine_440hz.wav");
    QueueItem {
        id: id.to_string(),
        track_id: None,
        uri: fixture_path.to_str().unwrap().to_string(),
        title: "Test Sine 440Hz".to_string(),
        artist: "Test Artist".to_string(),
        album: None,
        duration_ms: 1000,
    }
}

#[test]
fn preloading_keeps_the_restored_position_and_the_first_play_uses_it() {
    let (engine, _capture) = capturing_engine(0);
    engine.set_active_item(sine_item("restored"));
    let resume_at = Duration::from_millis(400);
    engine.seek(resume_at).expect("seek while idle");

    assert!(engine.preload_current().expect("preload"));
    assert_eq!(engine.position(), Some(resume_at));
    assert_eq!(engine.state(), domain::PlaybackState::Stopped);
    assert!(
        !engine.preload_current().expect("second preload"),
        "a loaded track is left alone"
    );

    engine.play().expect("play");
    let _ = run_until(&engine, |e| e.position().is_some_and(|p| p > resume_at));
    assert!(engine.position().is_some_and(|p| p > resume_at));
    let _ = engine.stop();
}

#[test]
fn preloading_does_nothing_without_a_local_track() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    assert!(!engine.preload_current().expect("empty queue"));

    engine.set_active_item(QueueItem {
        uri: "auralune-provider://youtube/track/abc".to_string(),
        ..sine_item("provider-1")
    });
    assert!(!engine.preload_current().expect("provider track"));
    assert_eq!(engine.current_uri(), None);
}

/// With a tempo change the output clock is not the position on the track.
#[test]
fn restoring_the_original_track_keeps_its_place_under_a_tempo_change() {
    let tones = Tones::new("restore-tempo");
    let (engine, _capture) = capturing_engine(0);
    engine
        .set_dsp_params(DspParams::new(DspEngine::SoundTouch, 0.0, 2.0, 1.0).expect("params"))
        .expect("tempo");
    let item = tones.item_lasting("long", 440.0, 0.3, 10);
    engine.load_uri(&item.uri).expect("load");
    engine.play().expect("play");
    run_until(&engine, reached(1500));
    engine.pause().expect("pause");
    let before = engine.position().expect("position");

    engine.restore_original_track().expect("restore");

    let after = engine.position().expect("position after restoring");
    assert!(
        after.abs_diff(before) < Duration::from_millis(100),
        "moved from {before:?} to {after:?}"
    );
}

const REMOTE: &str = "auralune-provider://test/restored";
const RESUME_AT: Duration = Duration::from_millis(400);

/// A restored remote song whose first lookup runs `during_lookup` and then answers.
fn restored_remote_song(
    during_lookup: impl Fn(&AudioEngine) -> Result<(), AudioEngineError> + Send + Sync + 'static,
) -> AudioEngine {
    let (engine, _capture) = capturing_engine(0);
    let handle: Arc<OnceLock<AudioEngine>> = Arc::default();
    let resolving = Arc::clone(&handle);
    engine.set_stream_uri_resolver(Box::new(move |_| {
        during_lookup(resolving.get().expect("engine handle"))?;
        Ok(ResolvedSourceUri::from_uri(audio_engine::uri::media_uri(
            &sine_item("remote").uri,
        )))
    }));
    handle.set(engine.clone()).ok();
    engine.set_active_item(QueueItem {
        uri: REMOTE.to_string(),
        ..sine_item("remote")
    });
    engine.seek(RESUME_AT).expect("seek while idle");
    engine
}

#[test]
fn a_song_opened_during_the_first_lookup_starts_at_its_beginning() {
    let engine = restored_remote_song(|engine| {
        engine.load_uri(&sine_item("picked").uri)?;
        Ok(())
    });

    engine.play().expect("play");

    assert_ne!(engine.current_uri().as_deref(), Some(REMOTE));
    assert_eq!(engine.position(), Some(Duration::ZERO));
}

#[test]
fn a_failed_first_lookup_keeps_the_restored_position() {
    let attempts = AtomicUsize::new(0);
    let engine = restored_remote_song(move |_| {
        if attempts.fetch_add(1, Ordering::SeqCst) == 0 {
            return Err(AudioEngineError::Validation("offline".into()));
        }
        Ok(())
    });

    assert!(engine.play().is_err());
    assert_eq!(engine.position(), Some(RESUME_AT));

    engine.play().expect("the second try");
    assert!(engine.position().is_some_and(|p| p >= RESUME_AT));
}

#[test]
fn a_pause_during_the_first_lookup_keeps_the_song_paused_at_its_place() {
    let pressed = AtomicUsize::new(0);
    let engine = restored_remote_song(move |engine| {
        if pressed.fetch_add(1, Ordering::SeqCst) == 0 {
            engine.pause()?;
        }
        Ok(())
    });

    engine.play().expect("play");
    assert_eq!(engine.state(), domain::PlaybackState::Paused);
    assert_eq!(engine.position(), Some(RESUME_AT));

    engine.play().expect("resume");
    assert_eq!(engine.state(), domain::PlaybackState::Playing);
    assert!(engine.position().is_some_and(|p| p >= RESUME_AT));
}
