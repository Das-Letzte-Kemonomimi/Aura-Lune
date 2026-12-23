//! The analyser's history and measurements, without a pipeline.

use audio_engine::analyser::{FrameAnalyser, SampleHistory, VisualFrame};
use audio_engine::spectrum::DISPLAY_BANDS;
use std::f32::consts::TAU;

const RATE: u32 = 48_000;
const BLOCK: usize = 480;

/// Appends `secs` of `frame(t)` starting at stream time `from`, in 10 ms blocks.
fn feed(history: &mut SampleHistory, from: f64, secs: f64, frame: impl Fn(f64) -> [f32; 2]) {
    let blocks = (secs * f64::from(RATE)) as usize / BLOCK;
    for block in 0..blocks {
        let at = |i: usize| from + (block * BLOCK + i) as f64 / f64::from(RATE);
        history.push(at(0), RATE, (0..BLOCK).map(|i| frame(at(i))));
    }
}

fn sine(hz: f64, amplitude: f32) -> impl Fn(f64) -> f32 {
    move |t| amplitude * ((t * hz).fract() as f32 * TAU).sin()
}

/// The left sample heard at `time`.
fn left_at(history: &SampleHistory, time: f64) -> Option<f32> {
    let frame = history.locate(time)?.frame;
    history.frames(frame..frame + 1).next().map(|f| f[0])
}

fn frame_at(history: &SampleHistory, time: f64) -> Option<VisualFrame> {
    FrameAnalyser::default().analyse(history, time)
}

fn loudest(bands: &[u8]) -> u8 {
    bands.iter().copied().max().unwrap_or_default()
}

#[test]
fn test_a_full_scale_sine_reads_its_true_peak_and_rms() {
    let mut history = SampleHistory::default();
    let tone = sine(1_000.0, 1.0);
    feed(&mut history, 0.0, 1.0, |t| [tone(t), 0.5 * tone(t)]);
    let frame = frame_at(&history, 0.5).expect("frame");
    let db = |amplitude: f32| 20.0 * amplitude.log10();
    assert!(db(frame.peak[0]).abs() < 0.05, "{:?}", frame.peak);
    assert!((db(frame.peak[1]) + 6.02).abs() < 0.05, "{:?}", frame.peak);
    assert!((db(frame.rms[0]) + 3.01).abs() < 0.05, "{:?}", frame.rms);
    assert!((db(frame.rms[1]) + 9.03).abs() < 0.05, "{:?}", frame.rms);
}

#[test]
fn test_channels_do_not_leak_into_each_other() {
    let mut history = SampleHistory::default();
    let (low, high) = (sine(200.0, 1.0), sine(5_000.0, 1.0));
    feed(&mut history, 0.0, 1.0, |t| [low(t), high(t)]);
    let [left, right] = frame_at(&history, 0.5).expect("frame").bands;
    let (bass, treble) = (..DISPLAY_BANDS / 2, DISPLAY_BANDS * 3 / 4..);
    assert!(loudest(&left[bass]) > 245 && loudest(&left[treble.clone()]) == 0);
    assert!(loudest(&right[bass]) == 0 && loudest(&right[treble]) > 245);
}

#[test]
fn test_the_window_follows_the_heard_position() {
    let mut history = SampleHistory::default();
    let tone = sine(1_000.0, 0.8);
    // Silence, then a tone from 1 s on. The tap is already at 2 s.
    feed(&mut history, 0.0, 2.0, |t| {
        if t < 1.0 { [0.0; 2] } else { [tone(t); 2] }
    });
    assert_eq!(frame_at(&history, 0.5), Some(VisualFrame::SILENT));
    let frame = frame_at(&history, 1.5).expect("frame");
    assert!((frame.peak[0] - 0.8).abs() < 0.01);
}

#[test]
fn test_a_gapless_change_keeps_the_old_track_until_it_was_heard() {
    let mut history = SampleHistory::default();
    feed(&mut history, 58.0, 2.0, |_| [0.25; 2]);
    feed(&mut history, 0.0, 1.0, |_| [0.75; 2]);
    assert_eq!(left_at(&history, 59.9), Some(0.25));
    assert_eq!(left_at(&history, 0.01), Some(0.75));
    // The window near the end of the old track must not reach into the new one.
    let run = history.locate(59.99).expect("old track").run;
    assert!(history.frames(run).all(|frame| frame == [0.25; 2]));
}

#[test]
fn test_after_a_seek_back_the_newest_audio_wins() {
    let mut history = SampleHistory::default();
    feed(&mut history, 10.0, 1.0, |_| [0.25; 2]);
    feed(&mut history, 10.5, 1.0, |_| [0.75; 2]);
    assert_eq!(left_at(&history, 10.7), Some(0.75));
}

#[test]
fn test_unknown_and_overwritten_positions_have_no_frame() {
    let mut history = SampleHistory::default();
    assert_eq!(frame_at(&history, 0.0), None);
    feed(&mut history, 0.0, 8.0, |_| [0.1; 2]);
    assert_eq!(frame_at(&history, 1.0), None, "overwritten");
    assert_eq!(frame_at(&history, 9.0), None, "not decoded yet");
    assert!(frame_at(&history, 8.0).is_some(), "the edge");
}

#[test]
fn test_a_run_shorter_than_the_window_has_no_frame() {
    let mut history = SampleHistory::default();
    feed(&mut history, 0.0, 0.05, |_| [0.1; 2]);
    assert_eq!(frame_at(&history, 0.02), None);
}

#[test]
fn test_wire_format() {
    let mut bands = [[0; DISPLAY_BANDS]; 2];
    bands[0][0] = 7;
    bands[1][DISPLAY_BANDS - 1] = 9;
    let bytes = VisualFrame {
        peak: [2.0, 1.0],
        rms: [0.0, 5.0],
        bands,
    }
    .to_bytes();
    assert_eq!(bytes.len(), 8 + 2 * DISPLAY_BANDS);
    assert_eq!(bytes[..9], [255, 255, 0, 128, 0, 0, 255, 255, 7]);
    assert_eq!(bytes.last(), Some(&9));
}
