//! Private end-of-track decisions: repeat of a remote track and the race with a manual switch.

use super::spectrum::spectrum_from_structure;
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
    let current = |engine: &AudioEngine| engine.current_queue_item().map(|i| i.id);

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

/// A `spectrum` message payload with these levels per channel.
fn magnitudes(channels: &[&[f32]]) -> gst::Structure {
    let channels = channels
        .iter()
        .map(|levels| gst::Array::new(levels.iter().copied()));
    gst::Structure::builder("spectrum")
        .field("magnitude", gst::Array::new(channels))
        .build()
}

#[test]
fn spectrum_messages_become_two_channels_of_bands() {
    gst::init().expect("GStreamer");
    let mut bands = crate::spectrum::DisplayBands::default();
    let mut parse = |s: &gst::Structure| spectrum_from_structure(s, 44_100, &mut bands);

    let stereo = magnitudes(&[&[0.0; 4], &[-75.0; 4]]);
    assert_eq!(
        parse(&stereo),
        Some([[1.0; 4], [0.0; 4]].concat()),
        "left, then right"
    );
    let single = magnitudes(&[&[-37.5; 4]]);
    assert_eq!(parse(&single), Some(vec![0.5; 8]), "mono plays on both");
    let flat = gst::Structure::builder("spectrum")
        .field("magnitude", gst::List::new([-37.5f32; 4]))
        .build();
    assert_eq!(parse(&flat), Some(vec![0.5; 8]));
    let empty = gst::Structure::builder("spectrum")
        .field("magnitude", gst::List::new(Vec::<f32>::new()))
        .build();
    assert_eq!(parse(&empty), None);
}
