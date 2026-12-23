//! A track switch that fails before the new source loads must leave the old song audible and the
//! queue cursor on it, never silent at volume 0 with the UI showing another track.

use audio_engine::AudioEngine;
use domain::PlaybackState;
use domain::queue::QueueItem;
use std::path::PathBuf;
use std::time::Duration;

fn fixture(name: &str) -> String {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures")
        .join(name)
        .to_str()
        .unwrap()
        .to_string()
}

fn item(id: &str, uri: String) -> QueueItem {
    QueueItem {
        id: id.to_string(),
        track_id: None,
        uri,
        title: id.to_string(),
        artist: "Test".to_string(),
        album: None,
        duration_ms: 1000,
    }
}

fn missing() -> String {
    "/definitely/not/here/missing.flac".to_string()
}

fn playing_engine(items: Vec<QueueItem>) -> AudioEngine {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.set_loop_mode(domain::LoopMode::Queue);
    engine.set_queue(items, Some(0)).expect("first track plays");
    assert_eq!(engine.state(), PlaybackState::Playing);
    // Let the fade-in of the first track finish.
    std::thread::sleep(Duration::from_millis(400));
    engine
}

#[test]
fn play_single_plays_a_song_without_adding_it_to_the_queue() {
    let engine = playing_engine(vec![item("a", fixture("test_sine_440hz.wav"))]);

    engine
        .play_single(item("single", fixture("test_sine_440hz.opus")))
        .expect("the single track plays");

    assert_eq!(engine.state(), PlaybackState::Playing);
    assert_eq!(
        engine.current_queue_item().map(|i| i.id),
        Some("single".to_string())
    );
    let queued: Vec<String> = engine.queue().items.into_iter().map(|i| i.id).collect();
    assert_eq!(queued, ["a"]);
}

fn assert_old_song_still_audible(engine: &AudioEngine, expected_id: &str) {
    assert_eq!(engine.state(), PlaybackState::Playing);
    assert_eq!(
        engine.current_queue_item().map(|i| i.id),
        Some(expected_id.to_string()),
        "the queue cursor stays on the song that is playing"
    );
    let applied = engine.applied_volume();
    assert!(
        (applied - engine.volume()).abs() < 0.01 && applied > 0.01,
        "the old song must stay audible: applied volume {applied}, user volume {}",
        engine.volume()
    );
}

#[test]
fn play_index_to_a_missing_file_keeps_the_old_song_audible() {
    let engine = playing_engine(vec![
        item("a", fixture("test_sine_440hz.wav")),
        item("gone", missing()),
    ]);

    assert!(engine.play_index(1).is_err());

    assert_old_song_still_audible(&engine, "a");
}

#[test]
fn play_next_into_a_missing_file_keeps_the_old_song_audible() {
    let engine = playing_engine(vec![
        item("a", fixture("test_sine_440hz.wav")),
        item("gone", missing()),
    ]);

    assert!(engine.play_next().is_err());

    assert_old_song_still_audible(&engine, "a");
}

#[test]
fn append_and_play_a_missing_file_keeps_the_old_song_audible() {
    let engine = playing_engine(vec![item("a", fixture("test_sine_440hz.wav"))]);

    assert!(
        engine
            .append_and_play(vec![item("gone", missing())], 0, None)
            .is_err()
    );

    assert_old_song_still_audible(&engine, "a");
}

#[test]
fn play_single_of_a_missing_file_keeps_the_old_song_audible() {
    let engine = playing_engine(vec![item("a", fixture("test_sine_440hz.wav"))]);

    assert!(engine.play_single(item("gone", missing())).is_err());

    assert_old_song_still_audible(&engine, "a");
}

#[test]
fn replacing_the_queue_with_a_missing_file_stops_playback_cleanly() {
    let engine = playing_engine(vec![item("a", fixture("test_sine_440hz.wav"))]);

    assert!(
        engine
            .set_queue(vec![item("gone", missing())], Some(0))
            .is_err()
    );

    // The old queue is gone, so there is no song to keep: nothing plays, and volume is back.
    assert_ne!(engine.state(), PlaybackState::Playing);
    assert!(engine.applied_volume() > 0.01);
}
