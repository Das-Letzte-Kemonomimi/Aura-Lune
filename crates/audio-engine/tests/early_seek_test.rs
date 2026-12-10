//! A seek that arrives while the pipeline is still starting.

mod common;

use common::*;
use std::time::{Duration, Instant};

/// The window is a few milliseconds wide and was hit about one time in eight, so the start is
/// repeated with the seek landing at different points of it.
const ATTEMPTS: u64 = 40;

fn seek_right_after_play(crossfade_ms: u64) {
    let tones = Tones::new(&format!("early-seek-{crossfade_ms}"));
    let item = tones.item("only", 440.0, 0.25);
    let near_end = Duration::from_millis(u64::from(TRACK_SECS) * 1000 - 250);

    for attempt in 0..ATTEMPTS {
        let (engine, _capture) = capturing_engine(crossfade_ms);
        engine.load_uri(&item.uri).expect("load");
        engine.play().expect("play");
        std::thread::sleep(Duration::from_micros(attempt * 100));

        engine.seek(near_end).expect("seek");

        let sought = Instant::now();
        // A frozen pipeline never reaches the end, and `run_until` gives up.
        run_until(&engine, stopped);
        // Only a quarter of a second is left. A dropped seek plays the whole track instead.
        assert!(
            sought.elapsed() < Duration::from_secs(2),
            "attempt {attempt}: the seek was ignored"
        );
    }
}

#[test]
fn a_seek_right_after_play_does_not_freeze_playback() {
    seek_right_after_play(0);
}

#[test]
fn a_seek_right_after_play_does_not_freeze_playback_with_crossfade() {
    seek_right_after_play(1500);
}
