//! What the status snapshot measures about the path to the output, for the Audio Path Inspector.

use crate::common::{RATE, Tones, play_queue, run_until};
use audio_engine::AudioEngine;
use domain::bit_perfect::ProcessingStage;
use domain::dynamics::DynamicsState;
use domain::output_path::AudioPathInfo;
use dsp_api::DspEngine;
use gstreamer as gst;
use gstreamer::prelude::*;
use std::ops::Range;
use std::sync::{Arc, Mutex};

fn silent_engine() -> AudioEngine {
    gst::init().expect("gst init");
    let sink = gst::ElementFactory::make("fakesink")
        .property("sync", true)
        .build()
        .expect("fakesink");
    AudioEngine::with_sink(sink).expect("engine")
}

/// An output that takes only `caps`, like a device with a fixed mix format.
fn engine_with_output(caps: &str) -> AudioEngine {
    gst::init().expect("gst init");
    let bin = gst::parse::bin_from_description(
        &format!("capsfilter caps={caps} ! fakesink sync=true"),
        true,
    )
    .expect("output bin");
    AudioEngine::with_sink(bin.upcast()).expect("engine")
}

fn path(engine: &AudioEngine) -> AudioPathInfo {
    engine.status_snapshot().audio_path
}

fn play_until_output_rate(engine: &AudioEngine, rate: u32) {
    run_until(engine, |e| path(e).output_sample_rate == Some(rate));
}

#[test]
fn an_idle_engine_knows_its_output_but_no_format() {
    let engine = silent_engine();

    assert_eq!(
        path(&engine),
        AudioPathInfo {
            sink: Some("fakesink".to_string()),
            buffer_ms: 600,
            dsp_latency_ms: Some(0.0),
            ..AudioPathInfo::default()
        }
    );
}

#[test]
fn the_formats_follow_the_track_and_disappear_on_stop() {
    let engine = silent_engine();
    let tones = Tones::new("audio-path-formats");

    play_queue(&engine, vec![tones.item("cd", 440.0, 0.2)]);
    play_until_output_rate(&engine, RATE);
    let first = path(&engine);
    assert_eq!(first.source_sample_rate, Some(RATE));
    assert_eq!(first.source_channels, Some(2));
    assert_eq!(first.output_format.as_deref(), Some("F32LE"));

    play_queue(
        &engine,
        vec![tones.item_at_rate("studio", 440.0, 0.2, 96_000)],
    );
    play_until_output_rate(&engine, 96_000);
    assert_eq!(path(&engine).source_sample_rate, Some(96_000));

    engine.stop().expect("stop");
    let stopped = path(&engine);
    assert_eq!(stopped.output_sample_rate, None);
    assert_eq!(stopped.output_format, None);
    assert_eq!(stopped.source_sample_rate, None);
}

#[test]
fn a_converting_output_reports_what_it_really_receives() {
    let engine = engine_with_output("audio/x-raw,format=S16LE,rate=48000");
    let tones = Tones::new("audio-path-converted");

    play_queue(&engine, vec![tones.item("cd", 440.0, 0.2)]);
    play_until_output_rate(&engine, 48_000);

    let path = path(&engine);
    assert_eq!(path.source_sample_rate, Some(RATE));
    assert_eq!(path.output_format.as_deref(), Some("S16LE"));
}

/// The stages reported while a 16-bit, 44.1 kHz stereo file plays into an output that takes only
/// `caps`. The limiter, which is on out of the box, is switched off so that the rest shows.
fn stages_into(caps: &str, test: &str) -> Vec<ProcessingStage> {
    let engine = engine_with_output(caps);
    let mut dynamics = DynamicsState::default();
    dynamics.limiter.enabled = false;
    engine.set_dynamics_state(&dynamics).expect("limiter off");
    let tones = Tones::new(test);

    play_queue(&engine, vec![tones.item("cd", 440.0, 0.2)]);
    run_until(&engine, |e| path(e).output_sample_rate.is_some());
    engine.status_snapshot().processing_stages
}

#[test]
fn an_output_that_takes_the_samples_as_they_are_stays_bit_perfect() {
    for (caps, test) in [
        ("audio/x-raw,format=F32LE,rate=44100,channels=2", "float"),
        ("audio/x-raw,format=S24LE,rate=44100,channels=2", "wider"),
        ("audio/x-raw,format=S16LE,rate=44100,channels=2", "same"),
    ] {
        assert_eq!(stages_into(caps, test), Vec::new(), "{caps}");
    }
}

#[test]
fn an_output_at_another_rate_is_reported_as_resampling() {
    let stages = stages_into("audio/x-raw,format=F32LE,rate=48000,channels=2", "rate");

    assert_eq!(stages, vec![ProcessingStage::Resample]);
}

#[test]
fn an_output_that_cannot_hold_the_samples_is_reported_as_a_format_conversion() {
    let stages = stages_into("audio/x-raw,format=S8,rate=44100,channels=2", "narrower");

    assert_eq!(stages, vec![ProcessingStage::SampleFormat]);
}

/// Bytes per second of the 16-bit, 44.1 kHz stereo test tone.
const SECOND: usize = RATE as usize * 4;

/// How many bytes of `range` reached the output different from what the file holds.
fn changed(heard: &Mutex<Vec<u8>>, file: &[u8], range: Range<usize>) -> usize {
    let heard = heard.lock().unwrap();
    heard[range.clone()]
        .iter()
        .zip(&file[range])
        .filter(|(a, b)| a != b)
        .count()
}

#[test]
fn a_16_bit_output_gets_the_file_untouched_and_dither_only_while_processing() {
    gst::init().expect("gst init");
    let bin = gst::parse::bin_from_description(
        "capsfilter caps=audio/x-raw,format=S16LE,rate=44100,channels=2 \
         ! fakesink name=capture sync=true signal-handoffs=true",
        true,
    )
    .expect("output bin");
    let heard: Arc<Mutex<Vec<u8>>> = Arc::default();
    let bytes = heard.clone();
    bin.by_name("capture")
        .expect("fakesink")
        .connect("handoff", false, move |args| {
            let buffer = args[1].get::<gst::Buffer>().expect("buffer");
            let map = buffer.map_readable().expect("readable buffer");
            bytes.lock().unwrap().extend_from_slice(map.as_slice());
            None
        });
    let engine = AudioEngine::with_sink(bin.upcast()).expect("engine");
    let mut dynamics = DynamicsState::default();
    dynamics.limiter.enabled = false;
    engine.set_dynamics_state(&dynamics).expect("limiter off");
    let tones = Tones::new("exact");
    let item = tones.item("cd", 440.0, 0.2);
    // The samples follow the 44-byte WAV header.
    let file = std::fs::read(&item.uri).expect("tone").split_off(44);
    let played = || heard.lock().unwrap().len();
    let play_to = |bytes: usize| {
        run_until(&engine, |_| played() >= bytes);
    };
    // A quarter of a second of audio that left the converter after the latest change.
    let next_window = || {
        let start = played() + SECOND / 4;
        play_to(start + SECOND / 4);
        start..start + SECOND / 4
    };

    play_queue(&engine, vec![item]);
    play_to(SECOND / 4);
    // The first moments carry the player's click-free fade-in.
    let steady = SECOND / 10..SECOND / 4;
    assert_eq!(changed(&heard, &file, steady), 0, "after the start");

    // The limiter leaves a tone this quiet alone, so only the dither can change it.
    dynamics.limiter.enabled = true;
    engine.set_dynamics_state(&dynamics).expect("limiter on");
    assert!(changed(&heard, &file, next_window()) > 0, "dithered");

    dynamics.limiter.enabled = false;
    engine.set_dynamics_state(&dynamics).expect("limiter off");
    assert_eq!(changed(&heard, &file, next_window()), 0, "exact again");
}

#[test]
fn a_downmixing_output_is_reported_as_channel_mixing() {
    let stages = stages_into("audio/x-raw,format=F32LE,rate=44100,channels=1", "mono");

    assert_eq!(stages, vec![ProcessingStage::ChannelMix]);
}

#[test]
fn the_buffer_size_is_the_one_the_listener_chose() {
    let engine = silent_engine();

    engine.set_audio_buffer_duration_ms(250).expect("buffer");

    assert_eq!(path(&engine).buffer_ms, 250);
}

#[test]
fn the_dsp_latency_is_measured_once_the_processor_exists() {
    let engine = silent_engine();
    let tones = Tones::new("audio-path-latency");
    engine
        .set_dsp_engine(DspEngine::RubberBand)
        .expect("dsp engine");
    assert_eq!(path(&engine).dsp_latency_ms, None, "nothing negotiated yet");

    play_queue(&engine, vec![tones.item("cd", 440.0, 0.2)]);
    play_until_output_rate(&engine, RATE);
    let latency = path(&engine).dsp_latency_ms.expect("a prepared engine");
    assert!(latency > 0.0 && latency < 500.0, "{latency} ms");

    engine.stop().expect("stop");
    assert_eq!(path(&engine).dsp_latency_ms, None, "no stream to measure");

    engine.set_dsp_engine(DspEngine::Bypass).expect("bypass");
    assert_eq!(path(&engine).dsp_latency_ms, Some(0.0));
}
