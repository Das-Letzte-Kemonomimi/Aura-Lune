//! Gapless playback: consecutive local tracks must share one unbroken audio timeline.
//!
//! The engine plays into a clocked `fakesink`. Every buffer is placed at the time the sink would
//! have played it, so a pause between two tracks shows up as silence, just like on speakers.

use audio_engine::{write_replaygain_tags_to_file, write_wav_file, AudioEngine, PlayerEvent};
use domain::dynamics::DynamicsState;
use domain::queue::{LoopMode, QueueItem};
use domain::replaygain::{ReplayGainConfig, ReplayGainMode};
use domain::PlaybackState;
use dsp_api::{DspEngine, DspParams};
use gstreamer as gst;
use gstreamer::prelude::*;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const RATE: u32 = 44_100;
/// Longer than what the pipeline buffers ahead of the output, so the first track is still playing
/// when the second one gets prepared.
const TRACK_SECS: u32 = 3;
/// A tone crosses zero for only a sample or so; anything longer is a hole in the audio.
const MAX_SILENT_SAMPLES: usize = RATE as usize / 1000;
/// The two tracks differ in loudness, which tells them apart in the capture.
const FIRST_AMPLITUDE: f32 = 0.4;
const SECOND_AMPLITUDE: f32 = 0.2;

struct Chunk {
    /// Clock time at which the output plays the first sample.
    play_at_ns: u64,
    left: Vec<f32>,
}

type Capture = Arc<Mutex<Vec<Chunk>>>;

fn capturing_engine() -> (AudioEngine, Capture) {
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
    engine.set_crossfade_duration_ms(0);
    (engine, capture)
}

/// What came out of the speakers, with silence wherever nothing was delivered.
fn timeline(capture: &Capture) -> Vec<f32> {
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

fn longest_silence(samples: &[f32]) -> usize {
    let mut longest = 0;
    let mut run = 0;
    for sample in samples {
        run = if sample.abs() < 0.005 { run + 1 } else { 0 };
        longest = longest.max(run);
    }
    longest
}

fn peak(samples: &[f32]) -> f32 {
    samples.iter().fold(0.0, |max, s| max.max(s.abs()))
}

struct Tones {
    dir: PathBuf,
}

impl Tones {
    fn new(test: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("auralune-gapless-{test}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        Self { dir }
    }

    fn item(&self, id: &str, hz: f32, amplitude: f32) -> QueueItem {
        let path = self.dir.join(format!("{id}.wav"));
        write_tone(&path, hz, amplitude);
        QueueItem {
            id: id.to_string(),
            track_id: None,
            uri: path.to_str().expect("utf-8 path").to_string(),
            title: id.to_string(),
            artist: "Test".to_string(),
            album: None,
            duration_ms: u64::from(TRACK_SECS) * 1000,
        }
    }
}

impl Tones {
    /// The same tone as FLAC, which carries ReplayGain tags that the decoder reads.
    fn flac_item(&self, id: &str, hz: f32, amplitude: f32, gain_db: Option<f64>) -> QueueItem {
        let mut item = self.item(id, hz, amplitude);
        let flac = self.dir.join(format!("{id}.flac"));
        let encoder = gst::parse::launch(&format!(
            "filesrc location=\"{}\" ! wavparse ! audioconvert ! flacenc ! filesink location=\"{}\"",
            item.uri,
            flac.display()
        ))
        .expect("flac encoder");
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

fn write_tone(path: &Path, hz: f32, amplitude: f32) {
    let samples: Vec<f32> = (0..RATE * TRACK_SECS)
        .flat_map(|i| {
            let value = amplitude * (std::f32::consts::TAU * hz * i as f32 / RATE as f32).sin();
            [value, value]
        })
        .collect();
    write_wav_file(path, &samples, RATE, 2).expect("write tone");
}

/// Drives the engine like the playback ticker does, until it stops or `done` says so.
fn run_until(engine: &AudioEngine, mut done: impl FnMut(&AudioEngine) -> bool) -> Vec<PlayerEvent> {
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

fn reached(millis: u64) -> impl FnMut(&AudioEngine) -> bool {
    move |engine| {
        engine
            .position()
            .is_some_and(|p| p >= Duration::from_millis(millis))
    }
}

fn looped(events: &[PlayerEvent]) -> bool {
    events.iter().any(|e| matches!(e, PlayerEvent::TrackLooped))
}

fn assert_no_gap(audio: &[f32]) {
    // Skip the edges: starting and stopping the output is not what these tests are about.
    let edge = RATE as usize / 2;
    let silence = longest_silence(&audio[edge..audio.len() - edge]);
    assert!(
        silence <= MAX_SILENT_SAMPLES,
        "{:.1} ms of silence between the tracks",
        silence as f32 * 1000.0 / RATE as f32
    );
}

fn assert_length(audio: &[f32], seconds: f32) {
    let got = audio.len() as f32 / RATE as f32;
    assert!(
        (got - seconds).abs() < 0.15,
        "expected {seconds} s of audio, got {got:.2} s"
    );
}

/// Loudness of the last second of the capture, away from the very end.
fn closing_peak(audio: &[f32]) -> f32 {
    let second = RATE as usize;
    peak(&audio[audio.len() - second..audio.len() - second / 10])
}

fn play_queue(engine: &AudioEngine, items: Vec<QueueItem>) {
    engine.restore_queue(items, Some(0));
    engine.play_index(0).expect("play");
}

fn stopped(engine: &AudioEngine) -> bool {
    engine.state() == PlaybackState::Stopped
}

fn current_id(engine: &AudioEngine) -> Option<String> {
    engine.current_queue_item().map(|item| item.id)
}

#[test]
fn two_tracks_play_back_to_back_without_a_gap() {
    let tones = Tones::new("back-to-back");
    let (engine, capture) = capturing_engine();
    play_queue(
        &engine,
        vec![
            tones.item("first", 440.0, FIRST_AMPLITUDE),
            tones.item("second", 660.0, SECOND_AMPLITUDE),
        ],
    );

    let mut position_at_change = None;
    run_until(&engine, |e| {
        if position_at_change.is_none() && current_id(e).as_deref() == Some("second") {
            position_at_change = Some((e.position(), e.duration()));
        }
        stopped(e)
    });

    let audio = timeline(&capture);
    let second = RATE as usize;
    let track = (RATE * TRACK_SECS) as usize;
    assert_no_gap(&audio);
    assert_length(&audio, 2.0 * TRACK_SECS as f32);
    assert!((peak(&audio[track / 2..track - second / 2]) - FIRST_AMPLITUDE).abs() < 0.02);
    assert!((closing_peak(&audio) - SECOND_AMPLITUDE).abs() < 0.02);
    // The queue, position and duration move over when the second track starts to play.
    let (position, duration) = position_at_change.expect("the queue moved to the second track");
    assert!(
        position.expect("position") < Duration::from_millis(300),
        "{position:?}"
    );
    assert_eq!(duration.map(|d| d.as_secs()), Some(u64::from(TRACK_SECS)));
}

#[test]
fn a_queue_edit_after_the_next_track_was_prepared_is_honoured() {
    let tones = Tones::new("queue-edit");
    let (engine, capture) = capturing_engine();
    let first = tones.item("first", 440.0, FIRST_AMPLITUDE);
    let replaced = tones.item("replaced", 660.0, SECOND_AMPLITUDE);
    let added = tones.item("added", 880.0, 0.1);
    play_queue(&engine, vec![first.clone(), replaced]);
    run_until(&engine, reached(500));

    engine.restore_queue(vec![first, added], Some(0));
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_eq!(current_id(&engine).as_deref(), Some("added"));
    assert_no_gap(&audio);
    assert!((closing_peak(&audio) - 0.1).abs() < 0.02);
}

#[test]
fn stop_after_current_set_late_still_stops_after_the_current_track() {
    let tones = Tones::new("stop-after");
    let (engine, capture) = capturing_engine();
    play_queue(
        &engine,
        vec![
            tones.item("first", 440.0, FIRST_AMPLITUDE),
            tones.item("second", 660.0, SECOND_AMPLITUDE),
        ],
    );
    run_until(&engine, reached(500));

    engine.set_stop_after_current(true);
    run_until(&engine, stopped);

    assert_eq!(current_id(&engine).as_deref(), Some("first"));
    assert_length(&timeline(&capture), TRACK_SECS as f32);
    assert!(!engine.stop_after_current(), "the switch is one-shot");
}

#[test]
fn repeating_one_track_loops_without_a_gap() {
    let tones = Tones::new("repeat");
    let (engine, capture) = capturing_engine();
    engine.set_loop_mode(LoopMode::Track);
    play_queue(&engine, vec![tones.item("only", 440.0, FIRST_AMPLITUDE)]);

    let mut events = run_until(&engine, reached(2000));
    // The position falls back when the second round starts.
    events.extend(run_until(&engine, |e| {
        e.position()
            .is_some_and(|p| p < Duration::from_millis(1000))
    }));
    events.extend(run_until(&engine, reached(500)));
    engine.set_loop_mode(LoopMode::None);
    run_until(&engine, stopped);
    assert!(looped(&events), "the host is told the track started over");

    let audio = timeline(&capture);
    assert_no_gap(&audio);
    assert_length(&audio, 2.0 * TRACK_SECS as f32);
}

#[test]
fn seeking_after_the_next_track_was_prepared_keeps_the_transition_gapless() {
    let tones = Tones::new("seek");
    let (engine, capture) = capturing_engine();
    play_queue(
        &engine,
        vec![
            tones.item("first", 440.0, FIRST_AMPLITUDE),
            tones.item("second", 660.0, SECOND_AMPLITUDE),
        ],
    );
    run_until(&engine, reached(800));

    engine.seek(Duration::from_millis(200)).expect("seek back");
    capture.lock().unwrap().clear();
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    assert_no_gap(&audio);
    assert_length(&audio, 2.0 * TRACK_SECS as f32 - 0.2);
}

#[test]
fn seeking_back_in_the_last_second_stays_on_the_same_track() {
    let tones = Tones::new("late-seek");
    let (engine, capture) = capturing_engine();
    play_queue(
        &engine,
        vec![
            tones.item("first", 440.0, FIRST_AMPLITUDE),
            tones.item("second", 660.0, SECOND_AMPLITUDE),
        ],
    );
    // By now the decoder has finished and the next track is already streaming into the buffers.
    run_until(&engine, reached(2600));

    engine.seek(Duration::from_secs(1)).expect("seek back");
    run_until(&engine, reached(1300));
    assert_eq!(current_id(&engine).as_deref(), Some("first"));
    assert!(engine.position().expect("position") < Duration::from_millis(2000));
    capture.lock().unwrap().clear();
    run_until(&engine, stopped);

    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    assert!((closing_peak(&timeline(&capture)) - SECOND_AMPLITUDE).abs() < 0.02);
}

#[test]
fn skipping_to_the_next_track_by_hand_still_works_once_it_is_prepared() {
    let tones = Tones::new("manual-next");
    let (engine, capture) = capturing_engine();
    play_queue(
        &engine,
        vec![
            tones.item("first", 440.0, FIRST_AMPLITUDE),
            tones.item("second", 660.0, SECOND_AMPLITUDE),
        ],
    );
    run_until(&engine, reached(500));

    engine.play_next().expect("next");
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    capture.lock().unwrap().clear();
    run_until(&engine, stopped);

    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    assert_length(&timeline(&capture), TRACK_SECS as f32);
}

#[test]
fn cutting_trailing_silence_goes_straight_into_the_next_track() {
    let tones = Tones::new("trim");
    let (engine, capture) = capturing_engine();
    play_queue(
        &engine,
        vec![
            tones.item("first", 440.0, FIRST_AMPLITUDE),
            tones.item("second", 660.0, SECOND_AMPLITUDE),
        ],
    );
    run_until(&engine, reached(500));

    engine
        .skip_to_track_end(Duration::from_millis(u64::from(TRACK_SECS) * 1000 - 40))
        .expect("skip");
    capture.lock().unwrap().clear();
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    assert_length(&audio, TRACK_SECS as f32 + 0.04);
    assert!(longest_silence(&audio[..RATE as usize]) <= MAX_SILENT_SAMPLES);
}

#[test]
fn replaygain_switches_exactly_at_the_track_boundary() {
    let tones = Tones::new("replaygain");
    let (engine, capture) = capturing_engine();
    let mut dynamics = DynamicsState::default();
    dynamics.limiter.enabled = false;
    engine.set_dynamics_state(&dynamics).expect("limiter off");
    engine
        .set_replaygain(ReplayGainConfig {
            mode: ReplayGainMode::Track,
            pre_amp_db: 0.0,
            fallback_gain_db: 0.0,
            prevent_clipping: false,
        })
        .expect("ReplayGain on");
    // Halved by its tag, left alone without a tag, quartered by its tag.
    play_queue(
        &engine,
        vec![
            tones.flac_item("tagged", 440.0, 0.4, Some(-6.02)),
            tones.flac_item("untagged", 660.0, 0.3, None),
            tones.flac_item("quiet", 880.0, 0.4, Some(-12.04)),
        ],
    );

    run_until(&engine, stopped);

    let audio = timeline(&capture);
    let track = (RATE * TRACK_SECS) as usize;
    let window = RATE as usize / 10;
    let margin = RATE as usize / 500;
    assert_no_gap(&audio);
    for (boundary, before, after) in [(track, 0.2, 0.3), (2 * track, 0.3, 0.1)] {
        let last = peak(&audio[boundary - window..boundary - margin]);
        let first = peak(&audio[boundary + margin..boundary + window]);
        assert!((last - before).abs() < 0.02, "before the boundary: {last}");
        assert!((first - after).abs() < 0.02, "after the boundary: {first}");
    }
}

#[test]
fn time_stretched_playback_is_gapless_too() {
    for engine_kind in [DspEngine::SoundTouch, DspEngine::RubberBand] {
        let tones = Tones::new(&format!("tempo-{engine_kind:?}"));
        let (engine, capture) = capturing_engine();
        engine
            .set_dsp_params(DspParams::new(engine_kind, 0.0, 1.25, 1.0).expect("params"))
            .expect("tempo");
        play_queue(
            &engine,
            vec![
                tones.item("first", 440.0, FIRST_AMPLITUDE),
                tones.item("second", 660.0, SECOND_AMPLITUDE),
            ],
        );

        run_until(&engine, stopped);

        let audio = timeline(&capture);
        assert_eq!(current_id(&engine).as_deref(), Some("second"));
        assert_no_gap(&audio);
        assert_length(&audio, 2.0 * TRACK_SECS as f32 / 1.25);
    }
}

#[test]
fn a_broken_next_file_does_not_cut_off_the_current_track() {
    let tones = Tones::new("broken-next");
    let (engine, capture) = capturing_engine();
    let broken = tones.item("broken", 660.0, SECOND_AMPLITUDE);
    std::fs::write(&broken.uri, b"this is not audio").expect("corrupt the file");
    play_queue(
        &engine,
        vec![tones.item("first", 440.0, FIRST_AMPLITUDE), broken],
    );

    let events = run_until(&engine, stopped);

    assert_length(&timeline(&capture), TRACK_SECS as f32);
    // The failure is reported when the broken track's turn comes.
    assert!(events.iter().any(|e| matches!(e, PlayerEvent::Error(_))));
    assert_eq!(current_id(&engine).as_deref(), Some("broken"));
}

#[test]
fn playing_again_after_stop_runs_the_whole_queue() {
    let tones = Tones::new("stop-play");
    let (engine, capture) = capturing_engine();
    play_queue(
        &engine,
        vec![
            tones.item("first", 440.0, FIRST_AMPLITUDE),
            tones.item("second", 660.0, SECOND_AMPLITUDE),
        ],
    );
    run_until(&engine, reached(500));

    engine.stop().expect("stop");
    capture.lock().unwrap().clear();
    engine.play().expect("play again");
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    assert_no_gap(&audio);
    assert_length(&audio, 2.0 * TRACK_SECS as f32);
}

#[test]
fn pausing_near_the_end_still_moves_on_to_the_next_track() {
    let tones = Tones::new("pause");
    let (engine, capture) = capturing_engine();
    play_queue(
        &engine,
        vec![
            tones.item("first", 440.0, FIRST_AMPLITUDE),
            tones.item("second", 660.0, SECOND_AMPLITUDE),
        ],
    );
    run_until(&engine, reached(1500));

    engine.pause().expect("pause");
    std::thread::sleep(Duration::from_millis(300));
    engine.poll_events();
    assert_eq!(current_id(&engine).as_deref(), Some("first"));
    engine.play().expect("resume");
    run_until(&engine, stopped);

    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    assert!((closing_peak(&timeline(&capture)) - SECOND_AMPLITUDE).abs() < 0.02);
}

#[test]
fn repeating_one_track_with_a_crossfade_set_still_loops() {
    let tones = Tones::new("repeat-fade");
    let (engine, _capture) = capturing_engine();
    engine.set_crossfade_duration_ms(500);
    engine.set_loop_mode(LoopMode::Track);
    play_queue(&engine, vec![tones.item("only", 440.0, FIRST_AMPLITUDE)]);

    let mut events = run_until(&engine, reached(2000));
    events.extend(run_until(&engine, |e| {
        e.position()
            .is_some_and(|p| p < Duration::from_millis(1000))
    }));
    events.extend(run_until(&engine, reached(500)));

    assert!(looped(&events));
    engine.stop().expect("stop");
}
