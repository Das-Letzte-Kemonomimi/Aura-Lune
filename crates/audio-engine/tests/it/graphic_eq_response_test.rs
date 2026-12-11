//! Measures the real GStreamer `equalizer-10bands` element and compares it with the golden
//! table that `src/utils/graphicEqResponse.test.ts` asserts against the TypeScript response
//! model. If either side drifts, one of the two tests fails.

use gstreamer as gst;
use gstreamer::prelude::*;
use gstreamer_app as gst_app;

const RATE: u32 = 48_000;
const TOLERANCE_DB: f64 = 0.3;

const FREQS_HZ: [u32; 10] = [25, 60, 120, 250, 500, 1000, 2000, 4000, 8000, 16000];

const BANDS_A: [f64; 10] = [6.0, 5.0, 4.0, 2.0, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0];
const BANDS_B: [f64; 10] = [-6.0, 3.0, -4.0, 5.0, -2.0, 4.0, -5.0, 6.0, -3.0, 5.0];

// Keep in sync with `GOLDEN_A` and `GOLDEN_B` in `src/utils/graphicEqResponse.test.ts`.
const GOLDEN_A: [f64; 10] = [7.01, 4.56, 4.89, 2.72, 0.91, 0.16, 0.03, 0.01, 0.0, 0.0];
const GOLDEN_B: [f64; 10] = [
    -6.13, 3.66, -2.38, 4.18, -0.64, 2.94, -3.17, 4.58, -1.87, 2.85,
];

/// RMS of the second half of a sine run through the equalizer with the given band gains.
fn run_rms(freq_hz: u32, bands: &[f64; 10]) -> f64 {
    gst::init().unwrap();
    let desc = format!(
        "audiotestsrc wave=sine freq={freq_hz} volume=0.5 num-buffers=15 samplesperbuffer=4800 ! \
         audio/x-raw,format=F32LE,rate={RATE},channels=1,layout=interleaved ! \
         equalizer-10bands name=eq ! appsink name=sink sync=false"
    );
    let pipeline = gst::parse::launch(&desc)
        .unwrap()
        .downcast::<gst::Pipeline>()
        .unwrap();
    let eq = pipeline.by_name("eq").unwrap();
    for (i, gain) in bands.iter().enumerate() {
        eq.set_property(&format!("band{i}"), *gain);
    }
    let sink = pipeline
        .by_name("sink")
        .unwrap()
        .downcast::<gst_app::AppSink>()
        .unwrap();

    pipeline.set_state(gst::State::Playing).unwrap();
    let mut samples: Vec<f32> = Vec::new();
    while let Some(sample) = sink.try_pull_sample(gst::ClockTime::from_seconds(10)) {
        let buffer = sample.buffer().unwrap();
        let map = buffer.map_readable().unwrap();
        let (chunks, _) = map.as_slice().as_chunks::<4>();
        samples.extend(chunks.iter().map(|b| f32::from_le_bytes(*b)));
    }
    assert!(sink.is_eos(), "the pipeline must reach EOS");
    pipeline.set_state(gst::State::Null).unwrap();

    let tail = &samples[samples.len() / 2..];
    let sum_sq: f64 = tail.iter().map(|s| f64::from(*s) * f64::from(*s)).sum();
    (sum_sq / tail.len() as f64).sqrt()
}

fn measured_gain_db(freq_hz: u32, bands: &[f64; 10]) -> f64 {
    let reference = run_rms(freq_hz, &[0.0; 10]);
    20.0 * (run_rms(freq_hz, bands) / reference).log10()
}

fn assert_matches_golden(name: &str, bands: &[f64; 10], golden: &[f64; 10]) {
    for (freq, expected) in FREQS_HZ.iter().zip(golden) {
        let measured = measured_gain_db(*freq, bands);
        assert!(
            (measured - expected).abs() <= TOLERANCE_DB,
            "{name} at {freq} Hz: engine {measured:.2} dB, golden {expected:.2} dB"
        );
    }
}

#[test]
fn engine_response_matches_golden_tables() {
    // One test function: GStreamer pipelines built concurrently from several threads can crash.
    assert_matches_golden("A (boosted bass)", &BANDS_A, &GOLDEN_A);
    assert_matches_golden("B (mixed gains)", &BANDS_B, &GOLDEN_B);
}
