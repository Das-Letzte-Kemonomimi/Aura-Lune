//! The analyser's history and measurements, without a pipeline.

use audio_engine::analyser::{
    FrameAnalyser, Loudness, SCOPE_POINTS, SCOPE_SECS, SampleHistory, ScopeTrace, VisualFrame,
};
use audio_engine::spectrum::{DISPLAY_BANDS, band_edges};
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

/// Bands of the left channel in dBFS with their centre frequency.
fn left_bands(frame: &VisualFrame) -> Vec<(f32, f32)> {
    let edges = band_edges(RATE);
    let db = |level: u8| (f32::from(level) / 255.0 - 1.0) * 75.0;
    (0..DISPLAY_BANDS)
        .map(|band| {
            (
                (edges[band] * edges[band + 1]).sqrt(),
                db(frame.bands[0][band]),
            )
        })
        .collect()
}

#[test]
fn test_neighbouring_bass_notes_are_told_apart() {
    let mut history = SampleHistory::default();
    // C2 and F2, 22 Hz apart.
    let (low, high) = (sine(65.4, 0.4), sine(87.3, 0.4));
    feed(&mut history, 0.0, 1.0, |t| [low(t) + high(t); 2]);
    let bands = left_bands(&frame_at(&history, 0.5).expect("frame"));
    let near = |hz: f32| {
        let distance = |band: &&(f32, f32)| (band.0 / hz).log2().abs();
        let closest = |a: &&(f32, f32), b: &&(f32, f32)| distance(a).total_cmp(&distance(b));
        bands.iter().min_by(closest).expect("band").1
    };
    let dip = near(77.0);
    assert!(
        near(65.4) > dip + 4.0 && near(87.3) > dip + 4.0,
        "{bands:?}"
    );
}

#[test]
fn test_a_kick_does_not_show_long_before_it_is_heard() {
    let mut history = SampleHistory::default();
    let kick = sine(60.0, 0.9);
    feed(&mut history, 0.0, 2.0, |t| {
        if t < 1.0 { [0.0; 2] } else { [kick(t); 2] }
    });
    let bass = |time: f64| {
        let bands = left_bands(&frame_at(&history, time).expect("frame"));
        bands.iter().map(|b| b.1).fold(f32::MIN, f32::max)
    };
    assert!(bass(0.955) < -70.0, "{}", bass(0.955));
    assert!(bass(1.0) > -20.0, "{}", bass(1.0));
    assert!(bass(1.05) > -8.0, "{}", bass(1.05));
}

/// Amplitudes of one channel of a trace.
fn amplitudes(scope: &ScopeTrace, channel: usize) -> Vec<f32> {
    let amplitude = |point: i8| f32::from(point) / 127.0 * scope.range;
    scope.points[channel]
        .iter()
        .map(|&p| amplitude(p))
        .collect()
}

#[test]
fn test_the_scope_holds_a_tone_still() {
    for hz in [55.0, 440.0, 1_000.0] {
        let mut history = SampleHistory::default();
        let tone = sine(hz, 0.5);
        feed(&mut history, 0.0, 1.0, |t| [tone(t), -tone(t)]);
        for time in [0.4, 0.4071, 0.4163, 0.4999] {
            let scope = frame_at(&history, time).expect("frame").scope;
            let [left, right] = [0, 1].map(|channel| amplitudes(&scope, channel));
            for i in 0..SCOPE_POINTS {
                // Rising through zero in the middle, wherever the tone was at that moment.
                let from_middle = (i as f64 + 0.5) / SCOPE_POINTS as f64 - 0.5;
                let expected = tone(1.0 + from_middle * SCOPE_SECS);
                assert!(
                    (left[i] - expected).abs() < 0.03,
                    "{hz} Hz, {time} s, point {i}"
                );
                assert!((left[i] + right[i]).abs() < 0.01);
            }
        }
    }
}

#[test]
fn test_the_scope_follows_the_right_channel_when_the_left_is_silent() {
    let mut history = SampleHistory::default();
    let tone = sine(200.0, 0.01);
    feed(&mut history, 0.0, 1.0, |t| [0.0, tone(t)]);
    let scope = frame_at(&history, 0.5033).expect("frame").scope;
    let right = amplitudes(&scope, 1);
    let middle = SCOPE_POINTS / 2;
    assert!(right[middle - 5] < 0.0 && right[middle + 5] > 0.0);
    // Quiet audio keeps its resolution.
    assert!((scope.range - 0.01).abs() < 1e-3 && scope.points[1].contains(&127));
    assert!(scope.points[0].iter().all(|&p| p == 0));
}

#[test]
fn test_loudness_reads_the_reference_tone_and_survives_a_seek() {
    let mut history = SampleHistory::default();
    let mut analyser = FrameAnalyser::default();
    // EBU Tech 3341: a stereo 1 kHz sine with a peak of -23 dBFS reads -23 LUFS.
    let tone = |db: f32| sine(1_000.0, 10.0f32.powf(db / 20.0));
    let (quiet, loud) = (tone(-23.0), tone(-13.0));
    let mut run = |history: &SampleHistory, from: f64, secs: f64| {
        let frames = (0..(secs * 60.0) as usize)
            .filter_map(|i| analyser.analyse(history, from + i as f64 / 60.0));
        frames.last().expect("frame").loudness
    };
    feed(&mut history, 0.0, 4.0, |t| [quiet(t); 2]);
    let Loudness {
        momentary,
        short_term,
    } = run(&history, 0.0, 3.8);
    assert!((momentary + 23.0).abs() < 0.1, "{momentary}");
    assert!((short_term + 23.0).abs() < 0.1, "{short_term}");

    feed(&mut history, 60.0, 4.0, |t| [loud(t); 2]);
    let after_seek = run(&history, 60.0, 0.6);
    assert!((after_seek.momentary + 13.0).abs() < 0.1, "{after_seek:?}");
    assert!(
        after_seek.short_term < -15.0,
        "still filling: {after_seek:?}"
    );
    // One frame far into known audio has its whole window at once.
    let filled = run(&history, 63.5, 0.02);
    assert!((filled.short_term + 13.0).abs() < 0.1, "{filled:?}");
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
        loudness: Loudness {
            momentary: -14.0,
            short_term: f32::NEG_INFINITY,
        },
        bands,
        scope: ScopeTrace {
            range: 1.0,
            points: [[-127; SCOPE_POINTS], [3; SCOPE_POINTS]],
        },
    }
    .to_bytes();
    let scope_at = 18 + 2 * DISPLAY_BANDS;
    assert_eq!(bytes.len(), scope_at + 2 * SCOPE_POINTS);
    assert!(bytes.len() < 1024, "Tauri's limit for direct messages");
    assert_eq!(bytes[..10], [255, 255, 0, 128, 0, 0, 255, 255, 0, 128]);
    assert_eq!(bytes[10..14], (-14.0f32).to_le_bytes());
    assert_eq!(bytes[14..18], f32::NEG_INFINITY.to_le_bytes());
    assert_eq!((bytes[18], bytes[scope_at - 1]), (7, 9));
    assert_eq!((bytes[scope_at], bytes.last()), (129, Some(&3)));
}
