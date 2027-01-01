//! Gapless playback: consecutive local tracks must share one unbroken audio timeline.
//!
//! The engine plays into a clocked `fakesink`. Every buffer is placed at the time the sink would
//! have played it, so a pause between two tracks shows up as silence, just like on speakers.

use crate::common::*;
use audio_engine::{AudioEngineError, PlayerEvent};
use domain::dynamics::DynamicsState;
use domain::queue::LoopMode;
use domain::replaygain::{ReplayGainConfig, ReplayGainMode};
use dsp_api::{DspEngine, DspParams};
use gstreamer as gst;
use gstreamer::prelude::*;
use std::time::Duration;

/// The two tracks differ in loudness, which tells them apart in the capture.
const FIRST_AMPLITUDE: f32 = 0.4;
const SECOND_AMPLITUDE: f32 = 0.2;

#[test]
fn two_tracks_play_back_to_back_without_a_gap() {
    let tones = Tones::new("back-to-back");
    let (engine, capture) = capturing_engine(0);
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
    let (engine, capture) = capturing_engine(0);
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
    let (engine, capture) = capturing_engine(0);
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
    let (engine, capture) = capturing_engine(0);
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
    let (engine, capture) = capturing_engine(0);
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
    let (engine, capture) = capturing_engine(0);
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
    let (engine, capture) = capturing_engine(0);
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
    let (engine, capture) = capturing_engine(0);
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
    let (engine, capture) = capturing_engine(0);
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
        let (engine, capture) = capturing_engine(0);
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
    let (engine, capture) = capturing_engine(0);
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
    let (engine, capture) = capturing_engine(0);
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
    let (engine, capture) = capturing_engine(0);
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
fn a_switch_that_fails_after_the_next_track_took_over_still_moves_on_to_it() {
    let tones = Tones::new("handover-during-switch");
    let (engine, capture) = capturing_engine(0);
    // A stream that takes a while to turn out to be unavailable.
    engine.set_stream_uri_resolver(Box::new(|_| {
        std::thread::sleep(Duration::from_millis(1500));
        Err(AudioEngineError::Validation("unavailable".into()))
    }));
    let mut stream = tones.item("stream", 880.0, 0.1);
    stream.uri = "auralune-provider://gone".to_string();
    play_queue(
        &engine,
        vec![
            tones.item("first", 440.0, FIRST_AMPLITUDE),
            tones.item("second", 660.0, SECOND_AMPLITUDE),
            stream,
        ],
    );
    run_until(&engine, reached(2300));

    // The switch runs off the ticker thread, as in the app, and outlasts the first track.
    let switching = engine.clone();
    let switch = std::thread::spawn(move || switching.play_index_at(2, None));
    run_until(&engine, |_| switch.is_finished());
    assert!(switch.join().expect("switch thread").is_err());

    run_until(&engine, |e| current_id(e).as_deref() == Some("second"));
    engine.set_stop_after_current(true);
    run_until(&engine, stopped);
    // The second track is not played a second time.
    assert_length(&timeline(&capture), 2.0 * TRACK_SECS as f32);
}

#[test]
fn a_file_the_processing_chain_has_to_resample_is_not_called_bit_perfect() {
    let tones = Tones::new("high-rate");
    // The capture harness is a 44.1 kHz output, which would be resampling of its own.
    gstreamer::init().expect("gst init");
    let sink = gstreamer::ElementFactory::make("fakesink")
        .property("sync", true)
        .build()
        .expect("fakesink");
    let engine = audio_engine::AudioEngine::with_sink(sink).expect("engine");
    engine.set_crossfade_duration_ms(0);
    let resampled = |e: &audio_engine::AudioEngine| {
        e.status_snapshot()
            .processing_stages
            .contains(&domain::bit_perfect::ProcessingStage::Resample)
    };
    play_queue(
        &engine,
        vec![
            tones.item_at_rate("dxd", 440.0, FIRST_AMPLITUDE, 352_800),
            tones.item_at_rate("hires", 660.0, SECOND_AMPLITUDE, 192_000),
        ],
    );

    run_until(&engine, reached(500));
    assert!(resampled(&engine));
    engine.play_index_at(1, None).expect("next");
    run_until(&engine, reached(500));
    assert!(!resampled(&engine));
    engine.stop().expect("stop");
}

/// MP4 and Opus files say where their audio ends; that is not where the slowed audio ends.
#[test]
fn slowed_playback_of_a_file_that_states_its_end_is_not_cut_off() {
    const FIXTURE_SECS: f32 = 0.3;
    let fixtures = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures");
    for name in ["tagged/tone.m4a", "tagged/tone.opus"] {
        let (engine, capture) = capturing_engine(0);
        // GStreamer's base and good plugins, all that CI has on Linux, cannot decode AAC.
        let has_aac = ["avdec_aac", "faad", "fdkaacdec", "mfaacdec"]
            .iter()
            .any(|decoder| gst::ElementFactory::find(decoder).is_some());
        if name.ends_with(".m4a") && !has_aac {
            eprintln!("skipped {name}: no AAC decoder");
            continue;
        }
        engine
            .set_dsp_params(DspParams::new(DspEngine::SoundTouch, 0.0, 0.5, 1.0).expect("params"))
            .expect("tempo");
        let file = fixtures.join(name);
        engine
            .load_uri(file.to_str().expect("utf-8 path"))
            .expect("load");
        engine.play().expect("play");

        run_until(&engine, stopped);

        assert_length(&timeline(&capture), FIXTURE_SECS / 0.5);
    }
}

/// Slowed to half speed, a track must keep its end when the next one has another sample rate.
fn assert_rate_change_keeps_the_end(engine_kind: DspEngine) {
    let tones = Tones::new(&format!("rate-change-{engine_kind:?}"));
    let (engine, capture) = capturing_engine(0);
    engine
        .set_dsp_params(DspParams::new(engine_kind, 0.0, 0.5, 1.0).expect("params"))
        .expect("tempo");
    play_queue(
        &engine,
        vec![
            tones.item("first", 440.0, FIRST_AMPLITUDE),
            tones.item_at_rate("second", 660.0, SECOND_AMPLITUDE, 48_000),
        ],
    );

    run_until(&engine, stopped);

    let audio = timeline(&capture);
    let got = audio.len() as f32 / RATE as f32;
    let expected = 2.0 * TRACK_SECS as f32 / 0.5;
    assert!(
        (got - expected).abs() < 0.03,
        "expected {expected} s of audio, got {got:.3} s"
    );
    // SoundTouch fades into a few ms of silence when it hands out its last samples.
    let edge = RATE as usize / 2;
    let silence = longest_silence(&audio[edge..audio.len() - edge]);
    assert!(silence < RATE as usize / 40, "{silence} silent samples");
}

#[test]
fn soundtouch_keeps_the_end_of_a_track_before_another_sample_rate() {
    assert_rate_change_keeps_the_end(DspEngine::SoundTouch);
}

#[test]
fn rubberband_keeps_the_end_of_a_track_before_another_sample_rate() {
    assert_rate_change_keeps_the_end(DspEngine::RubberBand);
}

#[test]
fn a_file_with_two_audio_streams_plays_the_first() {
    let tones = Tones::new("two-streams");
    let mut item = tones.item("two", 440.0, FIRST_AMPLITUDE);
    item.uri = item.uri.replace(".wav", ".mkv");
    let tone = |hz| {
        format!(
            "audiotestsrc num-buffers=100 volume=0.4 freq={hz} ! audio/x-raw,format=S16LE,rate={RATE},channels=2 ! mux."
        )
    };
    let (engine, capture) = capturing_engine(0);
    let writer = gst::parse::launch(&format!(
        "matroskamux name=mux ! filesink name=out {} {}",
        tone(440),
        tone(880)
    ))
    .expect("writer")
    .downcast::<gst::Bin>()
    .expect("bin");
    let out = writer.by_name("out").expect("filesink");
    out.set_property("location", &item.uri);
    writer.set_state(gst::State::Playing).expect("write");
    let done = writer.bus().expect("bus").timed_pop_filtered(
        gst::ClockTime::from_seconds(10),
        &[gst::MessageType::Eos, gst::MessageType::Error],
    );
    writer.set_state(gst::State::Null).expect("stop writing");
    assert!(matches!(
        done.expect("written").view(),
        gst::MessageView::Eos(..)
    ));

    // Twice: a decoder that starts over brings new streams.
    for _ in 0..2 {
        capture.lock().unwrap().clear();
        engine.load_uri(&item.uri).expect("load");
        engine.play().expect("play");
        run_until(&engine, reached(800));
        engine.stop().expect("stop");
        engine.play().expect("play again");
        capture.lock().unwrap().clear();
        run_until(&engine, reached(1500));
        engine.stop().expect("stop");

        let audio = timeline(&capture);
        assert!(tone_level(&audio, 440.0, 0.7) > 0.2);
        assert!(tone_level(&audio, 880.0, 0.7) < 0.05);
    }
}
