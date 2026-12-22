//! Playback harness: the engine plays into a clocked `fakesink`. Every buffer is placed at the time
//! the sink would have played it, so the tests see what the speakers would have produced.

// Each test binary uses its own part of the harness.
#![allow(dead_code)]

use audio_engine::{write_replaygain_tags_to_file, write_wav_file, AudioEngine, PlayerEvent};
use domain::queue::QueueItem;
use domain::PlaybackState;
use gstreamer as gst;
use gstreamer::prelude::*;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const RATE: u32 = 44_100;
/// Longer than what the pipeline buffers ahead of the output, so the first track is still playing
/// when the second one gets prepared.
pub const TRACK_SECS: u32 = 3;
/// A tone crosses zero for only a sample or so; anything longer is a hole in the audio.
pub const MAX_SILENT_SAMPLES: usize = RATE as usize / 1000;

pub struct Chunk {
    /// Clock time at which the output plays the first sample.
    play_at_ns: u64,
    left: Vec<f32>,
}

pub type Capture = Arc<Mutex<Vec<Chunk>>>;

pub fn capturing_engine(crossfade_ms: u64) -> (AudioEngine, Capture) {
    gst::init().expect("gst init");
    let bin = gst::parse::bin_from_description(
        &format!(
            "audioconvert ! audioresample ! audio/x-raw,format=F32LE,rate={RATE},channels=2 \
             ! fakesink name=capture sync=true signal-handoffs=true"
        ),
        true,
    )
    .expect("capture sink");
    let capture: Capture = Arc::default();
    let chunks = capture.clone();
    bin.by_name("capture")
        .expect("fakesink")
        .connect("handoff", false, move |args| {
            let sink = args[0].get::<gst::Element>().expect("sink");
            let buffer = args[1].get::<gst::Buffer>().expect("buffer");
            let pad = args[2].get::<gst::Pad>().expect("pad");
            let segment = pad.sticky_event::<gst::event::Segment>(0)?;
            let segment = segment.segment().downcast_ref::<gst::ClockTime>()?;
            let running = segment.to_running_time(buffer.pts()?)?;
            let play_at_ns = (sink.base_time()? + running).nseconds();
            let map = buffer.map_readable().expect("readable buffer");
            let left = map
                .as_chunks::<8>()
                .0
                .iter()
                .map(|frame| f32::from_le_bytes([frame[0], frame[1], frame[2], frame[3]]))
                .collect();
            chunks.lock().unwrap().push(Chunk { play_at_ns, left });
            None
        });
    let engine = AudioEngine::with_sink(bin.upcast()).expect("engine");
    engine.set_crossfade_duration_ms(crossfade_ms);
    (engine, capture)
}

/// What came out of the speakers, with silence wherever nothing was delivered.
pub fn timeline(capture: &Capture) -> Vec<f32> {
    let chunks = capture.lock().unwrap();
    let start = chunks.first().expect("some audio").play_at_ns;
    let mut out = Vec::new();
    for chunk in chunks.iter() {
        let offset_ns = u128::from(chunk.play_at_ns.saturating_sub(start));
        let offset = ((offset_ns * u128::from(RATE) + 500_000_000) / 1_000_000_000) as usize;
        let end = offset + chunk.left.len();
        if out.len() < end {
            out.resize(end, 0.0);
        }
        out[offset..end].copy_from_slice(&chunk.left);
    }
    out
}

pub fn longest_silence(samples: &[f32]) -> usize {
    let mut longest = 0;
    let mut run = 0;
    for sample in samples {
        run = if sample.abs() < 0.005 { run + 1 } else { 0 };
        longest = longest.max(run);
    }
    longest
}

pub fn peak(samples: &[f32]) -> f32 {
    samples.iter().fold(0.0, |max, s| max.max(s.abs()))
}

/// Amplitude of the `hz` tone in the 100 ms around `at` seconds (Goertzel), so two tones playing
/// at once can be told apart.
pub fn tone_level(audio: &[f32], hz: f32, at: f32) -> f32 {
    let len = RATE as usize / 10;
    let start = ((at * RATE as f32) as usize).saturating_sub(len / 2);
    let window = audio
        .get(start..start + len)
        .unwrap_or_else(|| panic!("no audio at {at} s"));
    let coeff = 2.0 * (std::f32::consts::TAU * hz / RATE as f32).cos();
    let (mut s1, mut s2) = (0.0f32, 0.0f32);
    for sample in window {
        (s1, s2) = (sample + coeff * s1 - s2, s1);
    }
    let power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    2.0 * power.max(0.0).sqrt() / len as f32
}

pub struct Tones {
    dir: PathBuf,
}

impl Tones {
    pub fn new(test: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("auralune-playback-{test}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        Self { dir }
    }

    pub fn item(&self, id: &str, hz: f32, amplitude: f32) -> QueueItem {
        self.item_at_rate(id, hz, amplitude, RATE)
    }

    pub fn item_at_rate(&self, id: &str, hz: f32, amplitude: f32, rate: u32) -> QueueItem {
        self.write_item(id, hz, amplitude, rate, TRACK_SECS)
    }

    /// A tone of another length than the usual `TRACK_SECS`.
    pub fn item_lasting(&self, id: &str, hz: f32, amplitude: f32, secs: u32) -> QueueItem {
        self.write_item(id, hz, amplitude, RATE, secs)
    }

    fn write_item(&self, id: &str, hz: f32, amplitude: f32, rate: u32, secs: u32) -> QueueItem {
        let path = self.dir.join(format!("{id}.wav"));
        write_tone(&path, hz, amplitude, rate, secs);
        QueueItem {
            id: id.to_string(),
            track_id: None,
            uri: path.to_str().expect("utf-8 path").to_string(),
            title: id.to_string(),
            artist: "Test".to_string(),
            album: None,
            duration_ms: u64::from(secs) * 1000,
        }
    }

    /// The same tone as FLAC, which carries ReplayGain tags that the decoder reads.
    pub fn flac_item(&self, id: &str, hz: f32, amplitude: f32, gain_db: Option<f64>) -> QueueItem {
        let mut item = self.item(id, hz, amplitude);
        let flac = self.dir.join(format!("{id}.flac"));
        let encoder = gst::parse::launch(
            "filesrc name=src ! wavparse ! audioconvert ! flacenc ! filesink name=sink",
        )
        .expect("flac encoder")
        .downcast::<gst::Bin>()
        .expect("encoder bin");
        encoder
            .by_name("src")
            .expect("filesrc")
            .set_property("location", &item.uri);
        encoder
            .by_name("sink")
            .expect("filesink")
            .set_property("location", flac.to_str().expect("utf-8 path"));
        encoder.set_state(gst::State::Playing).expect("encode");
        let done = encoder.bus().expect("bus").timed_pop_filtered(
            gst::ClockTime::from_seconds(10),
            &[gst::MessageType::Eos, gst::MessageType::Error],
        );
        encoder.set_state(gst::State::Null).expect("stop encoder");
        assert!(matches!(
            done.expect("encoder finished").view(),
            gst::MessageView::Eos(..)
        ));
        item.uri = flac.to_str().expect("utf-8 path").to_string();
        if let Some(gain_db) = gain_db {
            write_replaygain_tags_to_file(&item.uri, gain_db, f64::from(amplitude))
                .expect("write ReplayGain tags");
        }
        item
    }
}

impl Drop for Tones {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn write_tone(path: &Path, hz: f32, amplitude: f32, rate: u32, secs: u32) {
    let samples: Vec<f32> = (0..rate * secs)
        .flat_map(|i| {
            let value = amplitude * (std::f32::consts::TAU * hz * i as f32 / rate as f32).sin();
            [value, value]
        })
        .collect();
    write_wav_file(path, &samples, rate, 2).expect("write tone");
}

/// Drives the engine like the playback ticker does, until it stops or `done` says so.
pub fn run_until(
    engine: &AudioEngine,
    mut done: impl FnMut(&AudioEngine) -> bool,
) -> Vec<PlayerEvent> {
    let deadline = Instant::now() + Duration::from_secs(20);
    let mut events = Vec::new();
    while Instant::now() < deadline {
        events.extend(engine.poll_events());
        if done(engine) {
            return events;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    panic!("playback did not reach the expected point in time");
}

pub fn reached(millis: u64) -> impl FnMut(&AudioEngine) -> bool {
    move |engine| {
        engine
            .position()
            .is_some_and(|p| p >= Duration::from_millis(millis))
    }
}

pub fn looped(events: &[PlayerEvent]) -> bool {
    events.iter().any(|e| matches!(e, PlayerEvent::TrackLooped))
}

pub fn assert_no_gap(audio: &[f32]) {
    // Skip the edges: starting and stopping the output is not what these tests are about.
    let edge = RATE as usize / 2;
    let silence = longest_silence(&audio[edge..audio.len() - edge]);
    assert!(
        silence <= MAX_SILENT_SAMPLES,
        "{:.1} ms of silence between the tracks",
        silence as f32 * 1000.0 / RATE as f32
    );
}

pub fn assert_length(audio: &[f32], seconds: f32) {
    let got = audio.len() as f32 / RATE as f32;
    assert!(
        (got - seconds).abs() < 0.15,
        "expected {seconds} s of audio, got {got:.2} s"
    );
}

/// Loudness of the last second of the capture, away from the very end.
pub fn closing_peak(audio: &[f32]) -> f32 {
    let second = RATE as usize;
    peak(&audio[audio.len() - second..audio.len() - second / 10])
}

pub fn play_queue(engine: &AudioEngine, items: Vec<QueueItem>) {
    engine.restore_queue(items, Some(0));
    engine.play_index(0).expect("play");
}

pub fn stopped(engine: &AudioEngine) -> bool {
    engine.state() == PlaybackState::Stopped
}

pub fn current_id(engine: &AudioEngine) -> Option<String> {
    engine.current_queue_item().map(|item| item.id)
}
