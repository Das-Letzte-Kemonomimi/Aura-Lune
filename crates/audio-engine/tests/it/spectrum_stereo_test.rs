//! The live analyser on a playing pipeline.

use audio_engine::analyser::VisualFrame;
use audio_engine::{AudioEngine, write_wav_file};
use gstreamer as gst;
use std::f32::consts::TAU;
use std::sync::{Arc, Mutex};
use std::thread::sleep;
use std::time::Duration;

/// The frames received while a stereo file plays for 1.2 s, then stops for half a second.
fn frames_of(name: &str, rate: u32, frame: impl Fn(f32) -> [f32; 2]) -> Vec<VisualFrame> {
    frames_at_pace(name, rate, false, frame)
}

fn frames_at_pace(
    name: &str,
    rate: u32,
    slow: bool,
    frame: impl Fn(f32) -> [f32; 2],
) -> Vec<VisualFrame> {
    gst::init().expect("gst init");
    let path = std::env::temp_dir().join(format!("{name}_{rate}_{}.wav", std::process::id()));
    let samples: Vec<f32> = (0..rate * 2)
        .flat_map(|i| frame(i as f32 / rate as f32))
        .collect();
    write_wav_file(&path, &samples, rate, 2).expect("wav");

    let sink = gst::ElementFactory::make("fakesink")
        .property("sync", true)
        .build()
        .expect("fakesink");
    let engine = AudioEngine::with_sink(sink).expect("engine");
    let frames: Arc<Mutex<Vec<VisualFrame>>> = Arc::default();
    let received = Arc::clone(&frames);
    engine.set_visual_frames_slow(slow);
    engine.set_visual_frame_sink(Some(Arc::new(move |frame| {
        received.lock().unwrap().push(frame.clone());
    })));
    let uri = audio_engine::uri::media_uri(&path.to_string_lossy());
    engine.load_uri(&uri).expect("load");
    engine.play().expect("play");
    sleep(Duration::from_millis(1200));
    engine.stop().ok();
    sleep(Duration::from_millis(500));
    engine.set_visual_frame_sink(None);
    std::fs::remove_file(&path).ok();
    std::mem::take(&mut *frames.lock().unwrap())
}

/// A frame from the middle of the playback.
fn settled(frames: &[VisualFrame]) -> &VisualFrame {
    assert!(frames.len() > 20, "only {} frames", frames.len());
    &frames[frames.len() / 2]
}

fn loudest(bands: &[u8]) -> u8 {
    bands.iter().copied().max().unwrap_or_default()
}

#[test]
fn test_out_of_phase_bass_stays_visible() {
    let frames = frames_of("antiphase", 44_100, |t| {
        let s = 0.5 * (TAU * 100.0 * t).sin();
        [s, -s]
    });
    let frame = settled(&frames);
    assert!(loudest(&frame.bands[0]) > 204 && loudest(&frame.bands[1]) > 204);
    assert!((frame.peak[0] - 0.5).abs() < 0.02, "{:?}", frame.peak);
    assert!((frame.rms[1] - 0.354).abs() < 0.02, "{:?}", frame.rms);
    assert_eq!(
        frames.last(),
        Some(&VisualFrame::SILENT),
        "stopping clears the picture"
    );
}

#[test]
fn test_a_hard_panned_tone_shows_on_its_own_channel() {
    for rate in [44_100, 96_000] {
        let frames = frames_of("panned", rate, |t| [0.5 * (TAU * 1_000.0 * t).sin(), 0.0]);
        let frame = settled(&frames);
        assert!(loudest(&frame.bands[0]) > 204);
        assert_eq!(loudest(&frame.bands[1]), 0);
        assert_eq!(frame.peak[1], 0.0);
    }
}

#[test]
fn test_slow_frames_are_fewer_but_measure_the_same() {
    let frames = frames_at_pace("slow", 44_100, true, |t| {
        [0.5 * (TAU * 1_000.0 * t).sin(); 2]
    });
    // 1.2 s at 15 a second, with room for a busy machine and the start of the playback
    assert!((8..=20).contains(&frames.len()), "{} frames", frames.len());
    let frame = &frames[frames.len() / 2];
    assert!((frame.peak[0] - 0.5).abs() < 0.02, "{:?}", frame.peak);
    assert!(frame.loudness.momentary > -12.0, "{:?}", frame.loudness);
    assert_eq!(frames.last(), Some(&VisualFrame::SILENT));
}
