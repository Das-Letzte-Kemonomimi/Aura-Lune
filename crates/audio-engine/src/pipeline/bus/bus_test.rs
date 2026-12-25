//! Private end-of-track decisions: repeat of a remote track and the race with a manual switch.

use super::*;
use std::sync::atomic::AtomicUsize;

fn fixture_uri() -> String {
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures/test_sine_440hz.wav");
    crate::uri::media_uri(&path.to_string_lossy())
}

fn queue_item(id: &str, uri: String) -> QueueItem {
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

#[test]
fn repeat_of_a_remote_track_is_deferred_instead_of_resolved_on_the_ticker() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    let calls = Arc::new(AtomicUsize::new(0));
    {
        let calls = calls.clone();
        engine.set_stream_uri_resolver(Box::new(move |_| {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok(ResolvedSourceUri::from_uri(fixture_uri()))
        }));
    }
    engine.set_defer_remote_eos(true);
    engine
        .load_uri("auralune-provider://test/1")
        .expect("first load");
    assert_eq!(calls.load(Ordering::SeqCst), 1);

    let mut events = Vec::new();
    engine.replay_current("test", &mut events);

    assert_eq!(
        calls.load(Ordering::SeqCst),
        1,
        "the ticker thread must not wait for the network"
    );
    assert_eq!(
        events,
        vec![PlayerEvent::ReplayPending(
            "auralune-provider://test/1".to_string()
        )]
    );

    assert!(
        engine
            .finish_replay("auralune-provider://test/1")
            .expect("replay")
    );
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn repeat_of_a_local_track_still_reloads_in_place() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.set_defer_remote_eos(true);
    engine.load_uri(&fixture_uri()).expect("load");

    let mut events = Vec::new();
    engine.replay_current("test", &mut events);

    assert_eq!(events, vec![PlayerEvent::TrackLooped]);
}

#[test]
fn end_of_track_during_a_manual_switch_does_not_advance_the_queue_again() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.restore_queue(
        vec![
            queue_item("a", fixture_uri()),
            queue_item("b", fixture_uri()),
            queue_item("c", fixture_uri()),
        ],
        Some(0),
    );
    let current = |engine: &AudioEngine| engine.current_item().map(|i| i.id);

    let manual_switch = engine.begin_manual_switch();
    let mut events = Vec::new();
    engine.handle_eos(&mut events);
    assert_eq!(
        current(&engine).as_deref(),
        Some("a"),
        "the manual Next owns the cursor while it runs"
    );

    drop(manual_switch);
    engine.handle_eos(&mut events);
    assert_eq!(current(&engine).as_deref(), Some("b"));
}

#[test]
fn an_error_of_a_replaced_track_leaves_the_new_track_playing() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.load_uri(&fixture_uri()).expect("load");

    // A load holds the source lock when the ticker gets to the error of the track before it.
    let loading = engine.source_lock.lock_safe();
    let stopped = std::thread::scope(|scope| {
        let ticker = scope.spawn(|| engine.mark_errored());
        std::thread::sleep(Duration::from_millis(100));
        engine.source_gen.fetch_add(1, Ordering::SeqCst);
        drop(loading);
        ticker.join().expect("ticker")
    });
    assert!(!stopped);
    assert!(engine.current_uri().is_some());

    assert!(engine.mark_errored(), "an error of the loaded track counts");
    assert!(engine.current_uri().is_none());
}

const SEEK_TARGET: Duration = Duration::from_secs(30);

/// An engine that is silent because a seek has been waiting for the pipeline since `started_at`.
fn waiting_for_a_seek(started_at: Instant) -> AudioEngine {
    let engine = AudioEngine::new().expect("AudioEngine init");
    let mut inner = engine.inner.lock_safe();
    inner.volume.set_property("volume", 0.0f64);
    inner.transport.state = PlaybackState::Playing;
    inner.transport.pending_seek = Some(SEEK_TARGET);
    inner.transport.base_media_pos = SEEK_TARGET;
    inner.transport.base_sink_pts = SEEK_TARGET;
    inner.transport.deferred_seek_muted = true;
    inner.transport.deferred_seek_started_at = Some(started_at);
    drop(inner);
    engine
}

fn long_ago() -> Instant {
    Instant::now()
        .checked_sub(DEFERRED_SEEK_TIMEOUT)
        .expect("the clock reaches back that far")
}

fn element_volume(engine: &AudioEngine) -> f64 {
    engine.volume_element.property("volume")
}

#[test]
fn a_deferred_seek_that_never_lands_gives_the_sound_back() {
    let engine = waiting_for_a_seek(long_ago());

    engine.check_deferred_seek_timeout();

    assert_eq!(element_volume(&engine), engine.fade_level());
    let inner = engine.inner.lock_safe();
    assert!(!inner.transport.deferred_seek_muted);
    assert_eq!(inner.transport.deferred_seek_started_at, None);
    assert_eq!(inner.transport.pending_seek, None);
    // It plays from the start, so the position must not stay at the target.
    assert_eq!(inner.transport.base_media_pos, Duration::ZERO);
    assert_eq!(inner.transport.base_sink_pts, Duration::ZERO);
}

#[test]
fn a_deferred_seek_still_within_its_time_stays_muted() {
    let engine = waiting_for_a_seek(Instant::now());

    engine.check_deferred_seek_timeout();

    assert_eq!(element_volume(&engine), 0.0);
    let inner = engine.inner.lock_safe();
    assert!(inner.transport.deferred_seek_muted);
    assert_eq!(inner.transport.pending_seek, Some(SEEK_TARGET));
    assert_eq!(inner.transport.base_media_pos, SEEK_TARGET);
}

#[test]
fn a_timed_out_seek_leaves_a_running_fade_in_alone() {
    let engine = waiting_for_a_seek(long_ago());
    let fade_in = engine.bump_fade_generation();
    engine.fading_in_gen.store(fade_in, Ordering::SeqCst);

    engine.check_deferred_seek_timeout();

    assert_eq!(element_volume(&engine), 0.0, "the fade-in owns the volume");
    let inner = engine.inner.lock_safe();
    assert!(!inner.transport.deferred_seek_muted);
    assert_eq!(inner.transport.pending_seek, None);
}

#[test]
fn an_async_done_without_a_waiting_seek_changes_nothing() {
    let engine = waiting_for_a_seek(Instant::now());
    {
        let mut inner = engine.inner.lock_safe();
        inner.transport.deferred_seek_muted = false;
        inner.transport.deferred_seek_started_at = None;
        inner.volume.set_property("volume", 0.25f64);
    }

    engine.complete_deferred_seek_on_async_done();

    assert_eq!(element_volume(&engine), 0.25);
    let inner = engine.inner.lock_safe();
    assert_eq!(inner.transport.pending_seek, Some(SEEK_TARGET));
    assert_eq!(inner.transport.base_media_pos, SEEK_TARGET);
    assert_eq!(inner.transport.base_sink_pts, SEEK_TARGET);
}
