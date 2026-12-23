use audio_engine::spectrum::DISPLAY_BANDS;
use audio_engine::{AudioEngine, PlayerEvent, write_wav_file};
use gstreamer as gst;
use std::f32::consts::TAU;
use std::thread::sleep;
use std::time::Duration;

/// The last spectrum of a stereo file, split into left and right.
fn spectrum_of(name: &str, rate: u32, frame: impl Fn(f32) -> [f32; 2]) -> (Vec<f32>, Vec<f32>) {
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
    let uri = audio_engine::uri::media_uri(&path.to_string_lossy());
    engine.load_uri(&uri).expect("load");
    engine.play().expect("play");
    let mut last = Vec::new();
    for _ in 0..24 {
        sleep(Duration::from_millis(50));
        for event in engine.poll_events() {
            if let PlayerEvent::Spectrum(bands) = event {
                last = bands;
            }
        }
    }
    engine.stop().ok();
    std::fs::remove_file(&path).ok();
    assert_eq!(last.len(), 2 * DISPLAY_BANDS);
    let right = last.split_off(DISPLAY_BANDS);
    (last, right)
}

fn loudest(bands: &[f32]) -> f32 {
    bands.iter().copied().fold(0.0, f32::max)
}

#[test]
fn test_out_of_phase_bass_stays_visible() {
    let (left, right) = spectrum_of("antiphase", 44_100, |t| {
        let s = 0.5 * (TAU * 100.0 * t).sin();
        [s, -s]
    });
    assert!(loudest(&left) > 0.8 && loudest(&right) > 0.8);
}

#[test]
fn test_a_hard_panned_tone_shows_on_its_own_channel() {
    for rate in [44_100, 96_000] {
        let (left, right) = spectrum_of("panned", rate, |t| [0.5 * (TAU * 1_000.0 * t).sin(), 0.0]);
        assert!(loudest(&left) > 0.8);
        assert_eq!(loudest(&right), 0.0);
    }
}
