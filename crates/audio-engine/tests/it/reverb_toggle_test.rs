//! Switching the reverb on or off while the output does not take any audio.

use crate::common::Tones;
use audio_engine::AudioEngine;
use gstreamer as gst;
use gstreamer::prelude::*;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

/// Holds the output at its next buffer while closed.
#[derive(Default)]
struct Gate {
    state: Mutex<GateState>,
    changed: Condvar,
}

#[derive(Default)]
struct GateState {
    closed: bool,
    holding: bool,
}

impl Gate {
    fn pass(&self) {
        let mut state = self.state.lock().unwrap();
        while state.closed {
            state.holding = true;
            self.changed.notify_all();
            state = self.changed.wait(state).unwrap();
        }
        state.holding = false;
    }

    fn close_and_wait_until_stalled(&self) {
        let mut state = self.state.lock().unwrap();
        state.closed = true;
        let result = self
            .changed
            .wait_timeout_while(state, Duration::from_secs(5), |state| !state.holding)
            .unwrap();
        assert!(!result.1.timed_out(), "the output never got a buffer");
    }

    fn open(&self) {
        self.state.lock().unwrap().closed = false;
        self.changed.notify_all();
    }
}

/// Opens the gate even when the test fails, or stopping the engine would wait forever.
struct OpenOnDrop(Arc<Gate>);

impl Drop for OpenOnDrop {
    fn drop(&mut self) {
        self.0.open();
    }
}

fn wait_for_link(engine: &AudioEngine, linked: bool) {
    let deadline = Instant::now() + Duration::from_secs(2);
    while engine.is_reverb_linked() != linked {
        assert!(Instant::now() < deadline, "reverb linked: {}", !linked);
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn toggling_reverb_with_a_stalled_output_returns_quickly() {
    gst::init().expect("gst init");
    if gst::ElementFactory::find("freeverb").is_none() {
        return;
    }
    let gate = Arc::new(Gate::default());
    let sink = gst::ElementFactory::make("fakesink")
        .property("sync", true)
        .property("signal-handoffs", true)
        .build()
        .expect("fakesink");
    let sink_gate = gate.clone();
    sink.connect("handoff", false, move |_| {
        sink_gate.pass();
        None
    });
    let engine = AudioEngine::with_sink(sink).expect("engine");
    let _open = OpenOnDrop(gate.clone());
    let tones = Tones::new("reverb-toggle");
    engine
        .load_uri(&tones.item("a", 440.0, 0.5).uri)
        .expect("load");
    engine.play().expect("play");

    for enabled in [true, false] {
        gate.close_and_wait_until_stalled();
        let started = Instant::now();
        engine.set_reverb_params(enabled, 0.8, 0.3, 1.0, 0.45);
        let took = started.elapsed();
        assert!(took < Duration::from_millis(600), "{enabled}: {took:?}");
        assert_eq!(engine.is_reverb_linked(), !enabled, "still stalled");

        gate.open();
        wait_for_link(&engine, enabled);
    }
    engine.stop().expect("stop");
}
