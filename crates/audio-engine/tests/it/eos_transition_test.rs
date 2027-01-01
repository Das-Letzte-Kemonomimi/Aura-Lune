//! A deferred end-of-track transition (a remote track resolving in the background) must give way
//! to whatever the user picked while it was resolving.

use crate::common::{RATE, Tones, capturing_engine, current_id, play_queue, stopped};
use audio_engine::{AudioEngine, AudioEngineError, PlayerEvent};
use domain::PlaybackState;
use domain::queue::QueueItem;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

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

fn queue_items() -> Vec<QueueItem> {
    vec![
        item("a", fixture("test_sine_440hz.wav")),
        item("remote", "auralune-provider://test/slow".to_string()),
        item("picked", fixture("test_sine_440hz.opus")),
        item("after", fixture("test_sine_440hz.wav")),
    ]
}

#[test]
fn a_failed_deferred_load_does_not_override_a_song_picked_while_it_resolved() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    let handle: Arc<OnceLock<AudioEngine>> = Arc::new(OnceLock::new());
    let calls = Arc::new(AtomicUsize::new(0));
    {
        let (handle, calls) = (handle.clone(), calls.clone());
        engine.set_stream_uri_resolver(Box::new(move |uri| {
            calls.fetch_add(1, Ordering::SeqCst);
            // The user double-clicks the third queue row while the remote track resolves.
            handle
                .get()
                .expect("engine handle")
                .play_index_at(2, None)
                .expect("the picked song starts");
            Err(AudioEngineError::Pipeline(format!("cannot resolve {uri}")))
        }));
    }
    handle.set(engine.clone()).ok();

    // `advance_after_eos` already moved the cursor onto the remote item.
    engine.restore_queue(queue_items(), Some(1));
    let remote = engine.current_item().expect("remote item");

    let result = engine.finish_eos_advance(remote);

    assert!(matches!(result, Ok(None)), "superseded: {result:?}");
    assert_eq!(calls.load(Ordering::SeqCst), 1, "no other item was tried");
    assert_eq!(
        engine.current_item().map(|i| i.id),
        Some("picked".to_string()),
        "the song the user picked keeps the cursor"
    );
    assert_eq!(engine.state(), PlaybackState::Playing);
    assert!(
        engine
            .current_uri()
            .is_some_and(|uri| uri.contains("test_sine_440hz.opus"))
    );
}

#[test]
fn a_deferred_transition_for_an_item_that_is_no_longer_current_is_dropped() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.set_stream_uri_resolver(Box::new(|_| {
        panic!("a stale transition must not resolve anything")
    }));
    engine.restore_queue(queue_items(), Some(1));
    let remote = engine.current_item().expect("remote item");
    engine.restore_queue(queue_items(), Some(3));

    assert!(matches!(engine.finish_eos_advance(remote), Ok(None)));
}

#[test]
fn a_failed_deferred_load_still_skips_to_the_next_item_when_nothing_else_happened() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.set_stream_uri_resolver(Box::new(|uri| {
        Err(AudioEngineError::Pipeline(format!("cannot resolve {uri}")))
    }));
    engine.restore_queue(queue_items(), Some(1));
    let remote = engine.current_item().expect("remote item");

    let played = engine
        .finish_eos_advance(remote)
        .expect("the next item plays")
        .expect("not superseded");

    assert_eq!(played.id, "picked");
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn a_deferred_repeat_does_not_replace_a_song_picked_meanwhile() {
    let remote = "auralune-provider://test/slow";
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.set_stream_uri_resolver(Box::new(|_| {
        panic!("a stale repeat must not resolve anything")
    }));
    engine.restore_queue(queue_items(), Some(1));
    engine
        .play_index_at(2, None)
        .expect("the picked song starts");

    let repeated = engine.finish_replay(remote);

    assert!(matches!(repeated, Ok(false)), "{repeated:?}");
    assert_eq!(
        engine.current_item().map(|i| i.id),
        Some("picked".to_string())
    );
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn a_queue_with_unlike_tracks_plays_through_when_another_thread_loads_them() {
    let tones = Tones::new("deferred-eos");
    // Tracks of different sample rates are not overlapped, so each one ends for real.
    let (engine, _capture) = capturing_engine(200);
    engine.set_defer_eos(true);
    play_queue(
        &engine,
        vec![
            tones.item_at_rate("a", 440.0, 0.5, RATE),
            tones.item_at_rate("b", 440.0, 0.5, 48_000),
            tones.item_at_rate("c", 440.0, 0.5, RATE),
        ],
    );

    let mut heard = vec!["a".to_string()];
    let mut ends = 0;
    let deadline = Instant::now() + Duration::from_secs(30);
    std::thread::scope(|scope| {
        let mut host = None;
        loop {
            assert!(Instant::now() < deadline, "stuck after {heard:?}");
            for event in engine.poll_events() {
                if let PlayerEvent::EosPending(ticket) = event {
                    ends += 1;
                    let engine = &engine;
                    host = Some(scope.spawn(move || engine.finish_eos(ticket)));
                }
            }
            let current = current_id(&engine).expect("a current song");
            if heard.last() != Some(&current) {
                heard.push(current);
            }
            // The state is "stopped" for a moment in the middle of a load, too.
            let is_idle = host
                .as_ref()
                .is_none_or(std::thread::ScopedJoinHandle::is_finished);
            if ends > 0 && is_idle && stopped(&engine) {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    });

    assert_eq!(heard, ["a", "b", "c"]);
    assert_eq!(ends, 3);
}
