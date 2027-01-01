//! What the media controls hear about an automatic move to the next track.

use super::*;
use domain::PlaybackState;
use domain::queue::QueueItem;
use gstreamer as gst;
use std::path::Path;
use std::time::{Duration, Instant};

fn item(id: &str) -> QueueItem {
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/test_sine_440hz.wav");
    QueueItem {
        id: id.to_string(),
        track_id: None,
        uri: fixture.to_string_lossy().into_owned(),
        title: id.to_string(),
        artist: "Test".to_string(),
        album: None,
        duration_ms: 1000,
    }
}

/// Plays a queue of one track to its end, without a sound device.
fn at_the_end_of_a() -> (AudioEngine, EosTicket) {
    gst::init().expect("gst init");
    let sink = gst::ElementFactory::make("fakesink")
        .property("sync", true)
        .build()
        .expect("fakesink");
    let engine = AudioEngine::with_sink(sink).expect("engine");
    engine.set_defer_eos(true);
    engine.restore_queue(vec![item("a")], Some(0));
    engine.play_index_at(0, None).expect("play");

    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        for event in engine.poll_events() {
            if let PlayerEvent::EosPending(ticket) = event {
                return (engine, ticket);
            }
        }
        assert!(Instant::now() < deadline, "the track never ended");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn the_next_track_is_announced_once_it_plays() {
    let (engine, ticket) = at_the_end_of_a();
    assert!(engine.extend_queue_if_at_end("a", vec![item("b")]));

    let mut announced = Vec::new();
    let events = finish_and_announce(&engine, ticket, |item| {
        announced.push((item.id.clone(), engine.state()));
    });

    assert_eq!(events, vec![]);
    assert_eq!(announced, [("b".to_string(), PlaybackState::Playing)]);
}

#[test]
fn the_end_of_the_queue_announces_no_track() {
    let (engine, ticket) = at_the_end_of_a();

    finish_and_announce(&engine, ticket, |item| {
        panic!("{} is not a new track", item.id)
    });

    assert_eq!(engine.state(), PlaybackState::Stopped);
}
