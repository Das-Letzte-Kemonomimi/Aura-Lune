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
    engine.set_defer_eos(true);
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
    engine.set_defer_eos(true);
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

/// Plays the first of `items` with the end of a track left to the host, as in the app.
fn playing_deferred(items: Vec<QueueItem>) -> AudioEngine {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.set_defer_eos(true);
    engine.restore_queue(items, Some(0));
    engine.play_index(0).expect("play");
    engine
}

fn local_queue() -> Vec<QueueItem> {
    ["a", "b", "c"]
        .map(|id| queue_item(id, fixture_uri()))
        .to_vec()
}

fn current_id(engine: &AudioEngine) -> Option<String> {
    engine.current_item().map(|item| item.id)
}

/// Reports an end of track and returns the ticket for it.
fn end_of_track(engine: &AudioEngine) -> EosTicket {
    let mut events = Vec::new();
    engine.handle_eos(&mut events);
    match events[..] {
        [PlayerEvent::EosPending(ticket)] => ticket,
        _ => panic!("expected one pending end of track, got {events:?}"),
    }
}

fn wait_for(what: &str, mut done: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !done() {
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn a_deferred_end_of_track_changes_nothing_until_the_host_finishes_it() {
    let engine = playing_deferred(local_queue());
    let source_before = engine.source_gen.load(Ordering::SeqCst);

    let ticket = end_of_track(&engine);

    assert_eq!(current_id(&engine).as_deref(), Some("a"));
    assert_eq!(engine.state(), PlaybackState::Playing);
    assert_eq!(engine.source_gen.load(Ordering::SeqCst), source_before);
    assert!(engine.current_uri().is_some());

    assert_eq!(engine.finish_eos(ticket), vec![]);
    assert_eq!(current_id(&engine).as_deref(), Some("b"));
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn a_song_picked_before_the_deferred_end_of_track_runs_wins() {
    let engine = playing_deferred(local_queue());
    // A song ends only while it plays. The queue holds one file three times, so the pick is a
    // jump back to its start, and a player that is still starting does not make that jump.
    wait_for("playback", || {
        engine.position().is_some_and(|p| !p.is_zero())
    });
    let ticket = end_of_track(&engine);
    engine.play_index(2).expect("pick");
    let picked = engine.source_gen.load(Ordering::SeqCst);

    assert_eq!(engine.finish_eos(ticket), vec![]);

    assert_eq!(current_id(&engine).as_deref(), Some("c"));
    assert_eq!(engine.source_gen.load(Ordering::SeqCst), picked);
    // The stale ticket was taken: the end of the picked song counts again.
    let ticket = end_of_track(&engine);
    engine.finish_eos(ticket);
    assert_eq!(engine.state(), PlaybackState::Stopped, "end of the queue");
}

#[test]
fn stop_before_the_deferred_end_of_track_runs_stays_stopped() {
    let engine = playing_deferred(local_queue());
    let ticket = end_of_track(&engine);
    engine.stop().expect("stop");

    assert_eq!(engine.finish_eos(ticket), vec![]);

    assert_eq!(current_id(&engine).as_deref(), Some("a"));
    assert_eq!(engine.state(), PlaybackState::Stopped);
}

#[test]
fn a_second_end_of_track_is_ignored_while_one_is_pending() {
    let engine = playing_deferred(local_queue());
    let ticket = end_of_track(&engine);

    let mut events = Vec::new();
    engine.handle_eos(&mut events);

    assert_eq!(events, vec![]);
    engine.finish_eos(ticket);
    assert_eq!(current_id(&engine).as_deref(), Some("b"));
}

#[test]
fn stop_after_current_is_honoured_when_the_end_of_track_is_deferred() {
    let engine = playing_deferred(local_queue());
    engine.set_stop_after_current(true);

    let ticket = end_of_track(&engine);
    assert!(engine.stop_after_current(), "used up only when it runs");
    engine.finish_eos(ticket);

    assert_eq!(engine.state(), PlaybackState::Stopped);
    assert_eq!(current_id(&engine).as_deref(), Some("a"));
    assert!(!engine.stop_after_current());
}

#[test]
fn a_remote_next_track_is_still_handed_over_as_advance_pending() {
    let remote = queue_item("remote", "auralune-provider://test/1".to_string());
    let engine = playing_deferred(vec![queue_item("a", fixture_uri()), remote.clone()]);
    engine.set_stream_uri_resolver(Box::new(|_| panic!("only the host may resolve it")));

    let ticket = end_of_track(&engine);

    assert_eq!(
        engine.finish_eos(ticket),
        vec![PlayerEvent::AdvancePending(remote)]
    );
    assert_eq!(engine.state(), PlaybackState::Stopped);
}

#[test]
fn a_missing_next_file_is_reported_and_skipped_when_deferred() {
    let missing = std::env::temp_dir().join("auralune-no-such-file.wav");
    let missing = crate::uri::media_uri(&missing.to_string_lossy());
    let engine = playing_deferred(vec![
        queue_item("a", fixture_uri()),
        queue_item("missing song", missing),
        queue_item("c", fixture_uri()),
    ]);

    let ticket = end_of_track(&engine);
    let events = engine.finish_eos(ticket);

    assert!(
        matches!(&events[..], [PlayerEvent::Error(message)] if message.contains("missing song")),
        "{events:?}"
    );
    assert_eq!(current_id(&engine).as_deref(), Some("c"));
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn a_seek_back_before_the_deferred_end_of_track_runs_wins() {
    let engine = playing_deferred(local_queue());
    let ticket = end_of_track(&engine);
    engine.seek(Duration::ZERO).expect("seek");

    assert_eq!(engine.finish_eos(ticket), vec![]);

    assert_eq!(current_id(&engine).as_deref(), Some("a"));
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn an_end_of_track_during_the_deferred_load_is_not_lost() {
    let engine = playing_deferred(local_queue());
    let ticket = end_of_track(&engine);

    // The load of "b" waits here, with its end of track already being worked on.
    let source_lock = engine.source_lock.lock_safe();
    let during_load = std::thread::scope(|scope| {
        let host = scope.spawn(|| engine.finish_eos(ticket));
        wait_for("the load to start", || {
            engine.loading_gen.load(Ordering::SeqCst) != 0
        });
        let during_load = end_of_track(&engine);
        drop(source_lock);
        assert_eq!(host.join().expect("host"), vec![]);
        during_load
    });

    // That one was still about "a", so "b" is not skipped. The next one moves on.
    assert_eq!(engine.finish_eos(during_load), vec![]);
    assert_eq!(current_id(&engine).as_deref(), Some("b"));
    let ticket = end_of_track(&engine);
    engine.finish_eos(ticket);
    assert_eq!(current_id(&engine).as_deref(), Some("c"));
}

#[test]
fn a_deferred_repeat_gives_way_to_a_song_that_is_still_resolving() {
    const PLAYING: &str = "auralune-provider://test/playing";
    const PICKED: &str = "auralune-provider://test/picked";
    let engine = AudioEngine::new().expect("AudioEngine init");
    let (asked_tx, asked) = std::sync::mpsc::channel();
    let (answer, answer_rx) = std::sync::mpsc::channel::<()>();
    let gate = Mutex::new((asked_tx, answer_rx));
    engine.set_stream_uri_resolver(Box::new(move |uri| {
        if uri == PICKED {
            let gate = gate.lock_safe();
            gate.0.send(()).expect("the test is waiting");
            let _ = gate.1.recv_timeout(Duration::from_secs(10));
        }
        Ok(ResolvedSourceUri::from_uri(fixture_uri()))
    }));
    engine.restore_queue(
        vec![
            queue_item("playing", PLAYING.to_string()),
            queue_item("picked", PICKED.to_string()),
        ],
        Some(0),
    );
    engine.load_uri(PLAYING).expect("load");

    let repeated = std::thread::scope(|scope| {
        let picking = scope.spawn(|| engine.play_index(1));
        asked
            .recv_timeout(Duration::from_secs(10))
            .expect("the picked song resolves");
        // The old address is still the current one.
        assert_eq!(engine.current_uri().as_deref(), Some(PLAYING));
        let repeated = engine.finish_replay(PLAYING);
        answer.send(()).expect("the resolver is waiting");
        picking.join().expect("pick").expect("the pick plays");
        repeated
    });

    assert!(matches!(repeated, Ok(false)), "{repeated:?}");
    assert_eq!(engine.current_uri().as_deref(), Some(PICKED));
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn a_failed_automatic_load_does_not_skip_past_a_song_picked_meanwhile() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    let handle: Arc<OnceLock<AudioEngine>> = Arc::default();
    {
        let handle = handle.clone();
        engine.set_stream_uri_resolver(Box::new(move |uri| {
            let engine = handle.get().expect("engine handle");
            engine.play_index(2).expect("the picked song starts");
            Err(AudioEngineError::Pipeline(format!("cannot resolve {uri}")))
        }));
    }
    handle.set(engine.clone()).ok();
    engine.restore_queue(
        vec![
            queue_item("a", fixture_uri()),
            queue_item("remote", "auralune-provider://test/slow".to_string()),
            queue_item("picked", fixture_uri()),
            queue_item("after", fixture_uri()),
        ],
        Some(0),
    );

    engine.handle_eos(&mut Vec::new());

    assert_eq!(current_id(&engine).as_deref(), Some("picked"));
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn cutting_the_silence_at_the_end_leaves_a_pending_end_of_track_alone() {
    let engine = playing_deferred(local_queue());
    wait_for("playback", || {
        engine.duration().is_some() && engine.position().is_some_and(|p| !p.is_zero())
    });
    let ticket = end_of_track(&engine);

    let jumped = engine
        .skip_to_track_end(Duration::from_millis(900))
        .expect("skip");

    assert!(!jumped);
    assert_eq!(current_id(&engine).as_deref(), Some("a"));
    engine.finish_eos(ticket);
    assert_eq!(current_id(&engine).as_deref(), Some("b"));
}

#[test]
fn a_prepared_next_track_does_not_take_over_while_an_end_of_track_is_pending() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.set_defer_eos(true);
    engine.set_crossfade_duration_ms(300);
    engine.restore_queue(local_queue(), Some(0));
    engine.play_index(0).expect("play");
    let mut overlap = None;
    wait_for("the next track to be scheduled", || {
        engine.poll_events();
        let inner = engine.inner.lock_safe();
        let next = inner.source.deck.as_ref().and_then(|d| d.next.as_ref());
        overlap = next.and_then(|next| next.scheduled);
        overlap.is_some()
    });
    let (starts_at, _) = overlap.expect("scheduled");
    assert_eq!(current_id(&engine).as_deref(), Some("a"));
    let ticket = end_of_track(&engine);

    wait_for("the output to pass the start of the overlap", || {
        engine.poll_events();
        assert_eq!(current_id(&engine).as_deref(), Some("a"));
        let overlapping = starts_at + Duration::from_millis(100);
        engine.position().is_some_and(|p| p >= overlapping)
    });

    engine.finish_eos(ticket);
    assert_eq!(current_id(&engine).as_deref(), Some("b"));
}

#[test]
fn a_repeat_overtaken_by_a_picked_song_is_not_announced() {
    const REPEATED: &str = "auralune-provider://test/repeated";
    let engine = AudioEngine::new().expect("AudioEngine init");
    let handle: Arc<OnceLock<AudioEngine>> = Arc::default();
    {
        let handle = handle.clone();
        let calls = AtomicUsize::new(0);
        engine.set_stream_uri_resolver(Box::new(move |_| {
            if calls.fetch_add(1, Ordering::SeqCst) > 0 {
                let engine = handle.get().expect("engine handle");
                engine.play_index(1).expect("the picked song starts");
            }
            Ok(ResolvedSourceUri::from_uri(fixture_uri()))
        }));
    }
    handle.set(engine.clone()).ok();
    engine.restore_queue(
        vec![
            queue_item("repeated", REPEATED.to_string()),
            queue_item("picked", fixture_uri()),
        ],
        Some(0),
    );
    engine.load_uri(REPEATED).expect("load");

    let mut events = Vec::new();
    engine.replay_current("test", &mut events);

    assert_eq!(events, vec![]);
    assert_eq!(current_id(&engine).as_deref(), Some("picked"));
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn a_queue_of_one_song_on_repeat_all_reports_a_loop() {
    let song = vec![queue_item("a", fixture_uri())];
    let engine = playing_deferred(song);
    engine.set_loop_mode(LoopMode::Queue);

    let ticket = end_of_track(&engine);
    assert_eq!(engine.finish_eos(ticket), vec![PlayerEvent::TrackLooped]);
    assert_eq!(current_id(&engine).as_deref(), Some("a"));
    assert_eq!(engine.state(), PlaybackState::Playing);

    engine.set_defer_eos(false);
    let mut events = Vec::new();
    engine.handle_eos(&mut events);
    assert_eq!(events, vec![PlayerEvent::TrackLooped]);
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn moving_to_another_song_on_repeat_all_is_not_a_loop() {
    let engine = playing_deferred(local_queue());
    engine.set_loop_mode(LoopMode::Queue);

    for next in ["b", "c", "a"] {
        let ticket = end_of_track(&engine);
        assert_eq!(engine.finish_eos(ticket), vec![]);
        assert_eq!(current_id(&engine).as_deref(), Some(next));
    }
}

#[test]
fn a_song_that_cannot_be_loaded_again_is_not_reported_as_a_loop() {
    let gone = std::env::temp_dir().join(format!("auralune-gone-{}.wav", std::process::id()));
    let fixture = crate::uri::local_path(&fixture_uri());
    std::fs::copy(fixture, &gone).expect("copy");
    let uri = crate::uri::media_uri(&gone.to_string_lossy());
    let engine = playing_deferred(vec![queue_item("gone", uri)]);
    engine.set_loop_mode(LoopMode::Queue);
    let ticket = end_of_track(&engine);
    // Windows does not delete a file that the player still has open.
    let pipeline = engine.inner.lock_safe().pipeline.clone();
    pipeline
        .set_state(gst::State::Null)
        .expect("close the file");
    std::fs::remove_file(&gone).expect("remove");

    let events = engine.finish_eos(ticket);

    assert!(
        !events.is_empty() && events.iter().all(|e| matches!(e, PlayerEvent::Error(_))),
        "{events:?}"
    );
    assert_eq!(engine.state(), PlaybackState::Stopped);
}

#[test]
fn a_song_that_starts_over_because_the_others_are_missing_is_a_loop() {
    let missing = std::env::temp_dir().join("auralune-no-such-file.wav");
    let missing = crate::uri::media_uri(&missing.to_string_lossy());
    let engine = playing_deferred(vec![
        queue_item("a", fixture_uri()),
        queue_item("missing song", missing),
    ]);
    engine.set_loop_mode(LoopMode::Queue);

    let ticket = end_of_track(&engine);
    let events = engine.finish_eos(ticket);

    assert!(
        matches!(
            &events[..],
            [PlayerEvent::Error(_), PlayerEvent::TrackLooped]
        ),
        "{events:?}"
    );
    assert_eq!(current_id(&engine).as_deref(), Some("a"));
}

const REMOTE: &str = "auralune-provider://test/slow";

/// "a" has just ended and the remote song after it still has to resolve. `meanwhile` runs while
/// the host waits for its address.
fn waiting_for_a_remote_song(
    meanwhile: impl Fn(&AudioEngine) + Send + Sync + 'static,
) -> (AudioEngine, QueueItem) {
    let remote = queue_item("remote", REMOTE.to_string());
    let engine = playing_deferred(vec![queue_item("a", fixture_uri()), remote.clone()]);
    let handle: Arc<OnceLock<AudioEngine>> = Arc::default();
    {
        let handle = handle.clone();
        engine.set_stream_uri_resolver(Box::new(move |_| {
            meanwhile(handle.get().expect("engine handle"));
            Ok(ResolvedSourceUri::from_uri(fixture_uri()))
        }));
    }
    handle.set(engine.clone()).ok();
    let ticket = end_of_track(&engine);
    assert_eq!(
        engine.finish_eos(ticket),
        vec![PlayerEvent::AdvancePending(remote.clone())]
    );
    (engine, remote)
}

/// The song `id` is loaded and waits for Play, which it then answers at full volume.
fn assert_paused_on(engine: &AudioEngine, id: &str) {
    assert_eq!(current_id(engine).as_deref(), Some(id));
    assert!(engine.current_uri().is_some(), "the song is loaded");
    assert_eq!(engine.state(), PlaybackState::Paused);
    assert_eq!(element_volume(engine), engine.fade_level());
    let pipeline = engine.inner.lock_safe().pipeline.clone();
    assert_ne!(pipeline.current_state(), gst::State::Playing);

    engine.play_with_fade(true).expect("play");
    assert_eq!(engine.state(), PlaybackState::Playing);
    assert_eq!(element_volume(engine), engine.fade_level());
    wait_for("the song to play", || {
        engine.position().is_some_and(|p| !p.is_zero())
    });
}

#[test]
fn a_pause_before_the_deferred_end_of_track_runs_keeps_the_next_song_paused() {
    let engine = playing_deferred(local_queue());
    let ticket = end_of_track(&engine);
    engine.pause_with_fade(true).expect("pause");

    assert_eq!(engine.finish_eos(ticket), vec![]);

    assert_paused_on(&engine, "b");
}

#[test]
fn a_pause_just_before_the_end_of_track_is_noticed_keeps_the_next_song_paused() {
    let engine = playing_deferred(local_queue());
    engine.pause_with_fade(true).expect("pause");
    let ticket = end_of_track(&engine);

    engine.finish_eos(ticket);

    assert_paused_on(&engine, "b");
}

#[test]
fn a_pause_while_the_next_local_song_loads_keeps_it_paused() {
    let engine = playing_deferred(local_queue());
    let ticket = end_of_track(&engine);

    let source_lock = engine.source_lock.lock_safe();
    std::thread::scope(|scope| {
        let host = scope.spawn(|| engine.finish_eos(ticket));
        wait_for("the load to start", || {
            engine.loading_gen.load(Ordering::SeqCst) != 0
        });
        engine.pause().expect("pause");
        drop(source_lock);
        assert_eq!(host.join().expect("host"), vec![]);
    });

    assert_paused_on(&engine, "b");
}

#[test]
fn a_pause_while_a_remote_song_resolves_keeps_it_paused() {
    let (engine, remote) =
        waiting_for_a_remote_song(|engine| engine.pause_with_fade(true).expect("pause"));

    // The host still announces it: it is the current song now.
    let loaded = engine.finish_eos_advance(remote.clone()).expect("load");

    assert_eq!(loaded, Some(remote));
    assert_paused_on(&engine, "remote");
}

#[test]
fn a_pause_whose_fade_the_load_cuts_short_leaves_the_volume_up() {
    let (engine, remote) = waiting_for_a_remote_song(|engine| {
        let engine = engine.clone();
        std::thread::spawn(move || engine.pause_with_fade(true));
        std::thread::sleep(Duration::from_millis(12));
    });

    engine.finish_eos_advance(remote).expect("load");
    // The fade takes 32 ms at most.
    std::thread::sleep(Duration::from_millis(100));

    assert_paused_on(&engine, "remote");
}

#[test]
fn a_pause_whose_fade_a_joined_track_cuts_short_still_pauses() {
    let engine = playing_deferred(local_queue());

    std::thread::scope(|scope| {
        let pausing = scope.spawn(|| engine.pause_with_fade(true));
        std::thread::sleep(Duration::from_millis(12));
        // What a gapless change of track does.
        engine.source_gen.fetch_add(1, Ordering::SeqCst);
        pausing.join().expect("pausing").expect("pause");
    });

    assert_paused_on(&engine, "a");
}

#[test]
fn a_pause_while_a_repeated_song_loads_keeps_it_paused() {
    let engine = playing_deferred(local_queue());
    engine.set_loop_mode(LoopMode::Track);
    let ticket = end_of_track(&engine);
    engine.pause_with_fade(true).expect("pause");

    assert_eq!(engine.finish_eos(ticket), vec![], "it has not started over");

    assert_paused_on(&engine, "a");
}

#[test]
fn a_pause_while_a_repeated_remote_song_resolves_keeps_it_paused() {
    let (engine, remote) = waiting_for_a_remote_song(|engine| {
        if engine.loop_mode() == LoopMode::Track {
            engine.pause_with_fade(true).expect("pause");
        }
    });
    engine.finish_eos_advance(remote).expect("the song plays");
    engine.set_loop_mode(LoopMode::Track);
    let ticket = end_of_track(&engine);
    assert_eq!(
        engine.finish_eos(ticket),
        vec![PlayerEvent::ReplayPending(REMOTE.to_string())]
    );

    let repeated = engine.finish_replay(REMOTE).expect("load");

    assert!(!repeated);
    assert_paused_on(&engine, "remote");
}

#[test]
fn a_stop_while_a_remote_song_resolves_stays_stopped() {
    let (engine, remote) = waiting_for_a_remote_song(|engine| engine.stop().expect("stop"));

    engine.finish_eos_advance(remote).expect("load");

    assert_eq!(engine.state(), PlaybackState::Stopped);
    assert_eq!(element_volume(&engine), engine.fade_level());
    let pipeline = engine.inner.lock_safe().pipeline.clone();
    assert_eq!(pipeline.current_state(), gst::State::Null);
}

#[test]
fn a_play_pressed_after_a_pause_while_a_song_resolves_plays_it() {
    let (engine, remote) = waiting_for_a_remote_song(|engine| {
        engine.pause_with_fade(true).expect("pause");
        engine.play_with_fade(true).expect("play");
    });

    engine.finish_eos_advance(remote).expect("load");

    assert_eq!(current_id(&engine).as_deref(), Some("remote"));
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn a_song_picked_while_paused_plays_and_so_does_the_one_after_it() {
    let engine = playing_deferred(local_queue());
    engine.pause_with_fade(true).expect("pause");

    engine.play_index(1).expect("pick");
    assert_eq!(engine.state(), PlaybackState::Playing);

    let ticket = end_of_track(&engine);
    engine.finish_eos(ticket);
    assert_eq!(current_id(&engine).as_deref(), Some("c"));
    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn a_song_picked_again_before_its_pause_reached_the_output_plays() {
    let engine = playing_deferred(local_queue());
    wait_for("playback", || {
        engine.position().is_some_and(|p| !p.is_zero())
    });
    // The player is paused, but the output still reports that it plays.
    engine.inner.lock_safe().transport.state = PlaybackState::Paused;

    engine.play_index(0).expect("pick");

    assert_eq!(engine.state(), PlaybackState::Playing);
}

#[test]
fn a_stop_during_the_fade_of_a_pause_stays_stopped() {
    let engine = playing_deferred(local_queue());

    std::thread::scope(|scope| {
        let pausing = scope.spawn(|| engine.pause_with_fade(true));
        std::thread::sleep(Duration::from_millis(12));
        engine.stop().expect("stop");
        pausing.join().expect("pausing").expect("pause");
    });

    assert_eq!(engine.state(), PlaybackState::Stopped);
    let pipeline = engine.inner.lock_safe().pipeline.clone();
    assert_eq!(pipeline.current_state(), gst::State::Null);
}

fn missing_item(id: &str) -> QueueItem {
    let missing = std::env::temp_dir().join(format!("auralune-no-such-file-{id}.wav"));
    queue_item(id, crate::uri::media_uri(&missing.to_string_lossy()))
}

#[test]
fn giving_up_on_missing_songs_unloads_the_song_that_ended() {
    let engine = playing_deferred(vec![
        queue_item("a", fixture_uri()),
        missing_item("m1"),
        missing_item("m2"),
        missing_item("m3"),
    ]);

    let ticket = end_of_track(&engine);
    let events = engine.finish_eos(ticket);

    assert_eq!(events.len(), 3, "{events:?}");
    assert_eq!(current_id(&engine).as_deref(), Some("m3"));
    assert_eq!(engine.state(), PlaybackState::Stopped);
    assert_eq!(
        engine.current_uri(),
        None,
        "Play must not start \"a\" under the name of \"m3\""
    );
    assert!(engine.play().is_err(), "Play loads the queue's song");
}

#[test]
fn a_queue_that_ends_on_a_missing_song_unloads_the_song_that_ended() {
    let engine = playing_deferred(vec![queue_item("a", fixture_uri()), missing_item("m1")]);

    let ticket = end_of_track(&engine);
    engine.finish_eos(ticket);

    assert_eq!(current_id(&engine).as_deref(), Some("m1"));
    assert_eq!(engine.state(), PlaybackState::Stopped);
    assert_eq!(engine.current_uri(), None);
}

#[test]
fn a_queue_that_ends_normally_keeps_its_last_song_loaded() {
    let engine = playing_deferred(vec![queue_item("a", fixture_uri())]);

    let ticket = end_of_track(&engine);
    engine.finish_eos(ticket);

    assert_eq!(engine.state(), PlaybackState::Stopped);
    assert!(engine.current_uri().is_some(), "Play starts it again");
}

#[test]
fn an_end_of_track_during_a_switch_that_failed_is_caught_up_with() {
    let engine = playing_deferred(local_queue());

    let manual_switch = engine.begin_manual_switch();
    let mut events = Vec::new();
    engine.handle_eos(&mut events);
    assert_eq!(events, vec![], "the switch owns the queue");
    // The switch loaded nothing: "a" is still the source, and it has ended.
    drop(manual_switch);

    engine.retry_deferred_eos(&mut events);

    assert!(
        matches!(events[..], [PlayerEvent::EosPending(_)]),
        "{events:?}"
    );
}

#[test]
fn an_end_of_track_during_a_switch_that_went_through_is_forgotten() {
    let engine = playing_deferred(local_queue());

    let manual_switch = engine.begin_manual_switch();
    let mut events = Vec::new();
    engine.handle_eos(&mut events);
    engine.load_uri(&fixture_uri()).expect("the switch loads");
    drop(manual_switch);

    engine.retry_deferred_eos(&mut events);

    assert_eq!(events, vec![]);
    assert_eq!(current_id(&engine).as_deref(), Some("a"));
}

#[test]
fn a_seek_after_an_end_of_track_during_a_switch_forgets_it() {
    let engine = playing_deferred(local_queue());

    let manual_switch = engine.begin_manual_switch();
    let mut events = Vec::new();
    engine.handle_eos(&mut events);
    drop(manual_switch);
    engine.seek(Duration::ZERO).expect("seek");

    engine.retry_deferred_eos(&mut events);

    assert_eq!(events, vec![], "the song plays again from the start");
}

#[test]
fn a_play_pause_key_pauses_while_the_next_remote_song_resolves() {
    let seen: Arc<Mutex<Vec<bool>>> = Arc::default();
    let (engine, remote) = {
        let seen = seen.clone();
        waiting_for_a_remote_song(move |engine| {
            let mut seen = seen.lock_safe();
            seen.push(engine.is_playing_or_starting());
            engine.pause().expect("pause");
            seen.push(engine.is_playing_or_starting());
        })
    };

    engine.finish_eos_advance(remote).expect("load");

    assert_eq!(*seen.lock_safe(), [true, false]);
    assert_paused_on(&engine, "remote");
}

#[test]
fn a_stopped_player_is_not_about_to_play() {
    let engine = AudioEngine::new().expect("AudioEngine init");
    engine.restore_queue(local_queue(), Some(0));

    assert!(!engine.is_playing_or_starting());
}

#[test]
fn a_track_that_ended_during_a_load_that_fails_still_moves_on() {
    let engine = playing_deferred(local_queue());
    let ticket = end_of_track(&engine);

    // Another song was being looked up when the host got to the end of this one.
    engine.loading_gen.store(1, Ordering::SeqCst);
    assert_eq!(engine.finish_eos(ticket), vec![]);
    assert_eq!(current_id(&engine).as_deref(), Some("a"));
    engine.loading_gen.store(0, Ordering::SeqCst);

    let mut events = Vec::new();
    engine.retry_deferred_eos(&mut events);
    let Some(PlayerEvent::EosPending(ticket)) = events.pop() else {
        panic!("the end of the track was lost: {events:?}");
    };
    engine.finish_eos(ticket);
    assert_eq!(current_id(&engine).as_deref(), Some("b"));
}
