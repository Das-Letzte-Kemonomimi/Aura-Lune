//! Crossfade: consecutive local tracks must overlap, the old one fading out while the new one
//! fades in, on equal-power curves.

use crate::common::*;
use audio_engine::{AudioEngine, PlayerEvent};
use domain::bit_perfect::ProcessingStage;
use domain::dynamics::DynamicsState;
use domain::queue::{LoopMode, QueueItem};
use domain::replaygain::{ReplayGainConfig, ReplayGainMode};
use std::time::Duration;

const CROSSFADE_MS: u64 = 1000;
const FIRST_HZ: f32 = 440.0;
const SECOND_HZ: f32 = 1000.0;
const LEVEL: f32 = 0.4;
/// One crossfade shortens two tracks played in a row by its length.
const BOTH_SECS: f32 = 2.0 * TRACK_SECS as f32 - CROSSFADE_MS as f32 / 1000.0;

fn assert_level(audio: &[f32], hz: f32, at: f32, expected: f32) {
    let got = tone_level(audio, hz, at);
    assert!(
        (got - expected).abs() < 0.04,
        "{hz} Hz at {at} s: expected {expected:.3}, got {got:.3}"
    );
}

#[test]
fn two_tracks_overlap_on_equal_power_curves() {
    let tones = Tones::new("xfade-overlap");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    play_queue(
        &engine,
        vec![
            tones.item("first", FIRST_HZ, LEVEL),
            tones.item("second", SECOND_HZ, LEVEL),
        ],
    );

    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_length(&audio, BOTH_SECS);
    assert_no_gap(&audio);
    assert_level(&audio, FIRST_HZ, 1.0, LEVEL);
    assert_level(&audio, SECOND_HZ, 1.0, 0.0);
    // A quarter into the overlap and halfway through it: cos for the old track, sin for the new.
    for (at, progress) in [(2.25, 0.25f32), (2.5, 0.5), (2.75, 0.75)] {
        let angle = progress * std::f32::consts::FRAC_PI_2;
        assert_level(&audio, FIRST_HZ, at, LEVEL * angle.cos());
        assert_level(&audio, SECOND_HZ, at, LEVEL * angle.sin());
    }
    assert_level(&audio, FIRST_HZ, 4.0, 0.0);
    assert_level(&audio, SECOND_HZ, 4.0, LEVEL);
}

const THIRD_HZ: f32 = 2500.0;
/// Level of each track halfway through an overlap.
const HALFWAY: f32 = LEVEL * std::f32::consts::FRAC_1_SQRT_2;

fn two_tracks(tones: &Tones) -> Vec<QueueItem> {
    vec![
        tones.item("first", FIRST_HZ, LEVEL),
        tones.item("second", SECOND_HZ, LEVEL),
    ]
}

fn limiter_off(engine: &AudioEngine) {
    let mut dynamics = DynamicsState::default();
    dynamics.limiter.enabled = false;
    engine.set_dynamics_state(&dynamics).expect("limiter off");
}

fn on_track(id: &'static str) -> impl FnMut(&AudioEngine) -> bool {
    move |engine| current_id(engine).as_deref() == Some(id)
}

#[test]
fn the_queue_position_and_duration_move_over_as_the_overlap_starts() {
    let tones = Tones::new("xfade-handover");
    let (engine, _capture) = capturing_engine(CROSSFADE_MS);
    play_queue(&engine, two_tracks(&tones));

    run_until(&engine, on_track("second"));

    let position = engine.position().expect("position");
    assert!(position < Duration::from_millis(300), "{position:?}");
    assert_eq!(
        engine.duration().map(|d| d.as_secs()),
        Some(u64::from(TRACK_SECS))
    );
    // The position of the new track keeps running through and past the overlap.
    run_until(&engine, reached(1500));
    engine.stop().expect("stop");
}

#[test]
fn every_track_of_a_longer_queue_crossfades_into_the_next() {
    let tones = Tones::new("xfade-chain");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    let mut items = two_tracks(&tones);
    items.push(tones.item("third", THIRD_HZ, LEVEL));
    play_queue(&engine, items);

    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_length(&audio, 7.0);
    assert_no_gap(&audio);
    assert_level(&audio, FIRST_HZ, 2.5, HALFWAY);
    assert_level(&audio, SECOND_HZ, 2.5, HALFWAY);
    assert_level(&audio, SECOND_HZ, 3.5, LEVEL);
    assert_level(&audio, SECOND_HZ, 4.5, HALFWAY);
    assert_level(&audio, THIRD_HZ, 4.5, HALFWAY);
    assert_level(&audio, THIRD_HZ, 6.0, LEVEL);
}

#[test]
fn each_track_keeps_its_own_replaygain_during_the_overlap() {
    let tones = Tones::new("xfade-replaygain");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    limiter_off(&engine);
    engine
        .set_replaygain(ReplayGainConfig {
            mode: ReplayGainMode::Track,
            pre_amp_db: 0.0,
            fallback_gain_db: 0.0,
            prevent_clipping: false,
        })
        .expect("ReplayGain on");
    // Halved by its tag, then left alone without one.
    play_queue(
        &engine,
        vec![
            tones.flac_item("tagged", FIRST_HZ, LEVEL, Some(-6.02)),
            tones.flac_item("untagged", SECOND_HZ, LEVEL, None),
        ],
    );

    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_level(&audio, FIRST_HZ, 1.0, LEVEL / 2.0);
    assert_level(&audio, FIRST_HZ, 2.5, HALFWAY / 2.0);
    assert_level(&audio, SECOND_HZ, 2.5, HALFWAY);
    assert_level(&audio, SECOND_HZ, 4.0, LEVEL);
}

#[test]
fn next_crossfades_right_away() {
    let tones = Tones::new("xfade-next");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    play_queue(&engine, two_tracks(&tones));
    run_until(&engine, reached(500));

    engine.play_next().expect("next");
    capture.lock().unwrap().clear();
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    assert!(engine.position().expect("position") < Duration::from_millis(300));
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    // Both are heard at once, long before the first track would have ended.
    assert!(tone_level(&audio, FIRST_HZ, 0.3) > 0.2);
    assert!(tone_level(&audio, SECOND_HZ, 0.5) > 0.2);
    assert_level(&audio, FIRST_HZ, 1.5, 0.0);
    assert_level(&audio, SECOND_HZ, 1.5, LEVEL);
    assert_length(&audio, TRACK_SECS as f32);
}

#[test]
fn previous_crossfades_back() {
    let tones = Tones::new("xfade-previous");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    engine.restore_queue(two_tracks(&tones), Some(1));
    engine.play_index_at(1, None).expect("play");
    run_until(&engine, reached(500));

    engine.play_previous().expect("previous");
    capture.lock().unwrap().clear();
    assert_eq!(current_id(&engine).as_deref(), Some("first"));
    run_until(&engine, reached(1500));

    let audio = timeline(&capture);
    assert!(tone_level(&audio, SECOND_HZ, 0.3) > 0.2);
    assert!(tone_level(&audio, FIRST_HZ, 0.5) > 0.2);
    assert_level(&audio, SECOND_HZ, 1.3, 0.0);
    engine.stop().expect("stop");
}

#[test]
fn skipping_during_an_overlap_moves_on_to_the_third_track() {
    let tones = Tones::new("xfade-double-skip");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    let mut items = two_tracks(&tones);
    items.push(tones.item("third", THIRD_HZ, LEVEL));
    play_queue(&engine, items);
    run_until(&engine, reached(500));

    engine.play_next().expect("next");
    engine.play_next().expect("next again");
    capture.lock().unwrap().clear();
    run_until(&engine, reached(1800));

    let audio = timeline(&capture);
    assert_eq!(current_id(&engine).as_deref(), Some("third"));
    assert_level(&audio, FIRST_HZ, 0.5, 0.0);
    assert_level(&audio, THIRD_HZ, 1.5, LEVEL);
    engine.stop().expect("stop");
}

#[test]
fn seeking_during_the_overlap_stays_on_the_new_track() {
    let tones = Tones::new("xfade-seek-during");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    play_queue(&engine, two_tracks(&tones));
    run_until(&engine, on_track("second"));

    engine.seek(Duration::from_secs(1)).expect("seek");
    capture.lock().unwrap().clear();
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_level(&audio, FIRST_HZ, 0.5, 0.0);
    assert_level(&audio, SECOND_HZ, 0.5, LEVEL);
    assert_length(&audio, TRACK_SECS as f32 - 1.0);
}

#[test]
fn seeking_before_the_overlap_still_crossfades() {
    let tones = Tones::new("xfade-seek-before");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    play_queue(&engine, two_tracks(&tones));
    // The next track is on the mixer by now.
    run_until(&engine, reached(800));

    engine.seek(Duration::from_millis(200)).expect("seek back");
    capture.lock().unwrap().clear();
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    assert_length(&audio, BOTH_SECS - 0.2);
    assert_level(&audio, FIRST_HZ, 2.3, HALFWAY);
    assert_level(&audio, SECOND_HZ, 2.3, HALFWAY);
}

#[test]
fn seeking_in_a_track_that_was_faded_in_keeps_its_next_crossfade() {
    let tones = Tones::new("xfade-seek-after");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    let mut items = two_tracks(&tones);
    items.push(tones.item("third", THIRD_HZ, LEVEL));
    play_queue(&engine, items);
    run_until(&engine, on_track("second"));
    // Past the overlap, so the first track has been unplugged.
    run_until(&engine, reached(1400));

    engine.seek(Duration::from_millis(200)).expect("seek back");
    capture.lock().unwrap().clear();
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_eq!(current_id(&engine).as_deref(), Some("third"));
    assert_no_gap(&audio);
    assert_length(&audio, BOTH_SECS - 0.2);
    assert_level(&audio, SECOND_HZ, 2.3, HALFWAY);
    assert_level(&audio, THIRD_HZ, 2.3, HALFWAY);
}

#[test]
fn pausing_during_the_overlap_resumes_it() {
    let tones = Tones::new("xfade-pause");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    play_queue(&engine, two_tracks(&tones));
    run_until(&engine, on_track("second"));

    engine.pause().expect("pause");
    std::thread::sleep(Duration::from_millis(300));
    engine.poll_events();
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    engine.play().expect("resume");
    capture.lock().unwrap().clear();
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert!(tone_level(&audio, FIRST_HZ, 0.1) > 0.2);
    assert_level(&audio, SECOND_HZ, 2.0, LEVEL);
}

#[test]
fn a_queue_edit_after_the_crossfade_was_scheduled_is_honoured() {
    let tones = Tones::new("xfade-queue-edit");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    let first = tones.item("first", FIRST_HZ, LEVEL);
    let replaced = tones.item("replaced", SECOND_HZ, LEVEL);
    let added = tones.item("added", THIRD_HZ, LEVEL);
    play_queue(&engine, vec![first.clone(), replaced]);
    run_until(&engine, reached(500));

    engine.restore_queue(vec![first, added], Some(0));
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_eq!(current_id(&engine).as_deref(), Some("added"));
    assert_length(&audio, BOTH_SECS);
    assert_level(&audio, SECOND_HZ, 2.5, 0.0);
    assert_level(&audio, THIRD_HZ, 2.5, HALFWAY);
}

#[test]
fn stop_after_current_set_late_plays_the_whole_track_at_full_level() {
    let tones = Tones::new("xfade-stop-after");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    play_queue(&engine, two_tracks(&tones));
    run_until(&engine, reached(500));

    engine.set_stop_after_current(true);
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_eq!(current_id(&engine).as_deref(), Some("first"));
    assert_length(&audio, TRACK_SECS as f32);
    assert_level(&audio, FIRST_HZ, 2.8, LEVEL);
    assert_level(&audio, SECOND_HZ, 2.8, 0.0);
}

#[test]
fn turning_crossfade_off_mid_track_plays_back_to_back() {
    let tones = Tones::new("xfade-off");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    play_queue(&engine, two_tracks(&tones));
    run_until(&engine, reached(500));

    engine.set_crossfade_duration_ms(0);
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_no_gap(&audio);
    assert_length(&audio, 2.0 * TRACK_SECS as f32);
    assert_level(&audio, FIRST_HZ, 2.8, LEVEL);
    assert_level(&audio, SECOND_HZ, 3.2, LEVEL);
}

#[test]
fn repeating_one_track_loops_back_to_back() {
    let tones = Tones::new("xfade-repeat");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    engine.set_loop_mode(LoopMode::Track);
    play_queue(&engine, vec![tones.item("only", FIRST_HZ, LEVEL)]);

    let mut events = run_until(&engine, reached(2000));
    events.extend(run_until(&engine, |e| {
        e.position()
            .is_some_and(|p| p < Duration::from_millis(1000))
    }));
    events.extend(run_until(&engine, reached(500)));
    engine.set_loop_mode(LoopMode::None);
    run_until(&engine, stopped);

    assert!(looped(&events));
    let audio = timeline(&capture);
    assert_no_gap(&audio);
    assert_length(&audio, 2.0 * TRACK_SECS as f32);
}

#[test]
fn tracks_with_different_sample_rates_are_not_mixed() {
    let tones = Tones::new("xfade-rates");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    play_queue(
        &engine,
        vec![
            tones.item("first", FIRST_HZ, LEVEL),
            tones.item_at_rate("second", SECOND_HZ, LEVEL, 48_000),
        ],
    );

    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    // One after the other, as the plain fade does.
    let seconds = audio.len() as f32 / RATE as f32;
    assert!(seconds > 2.0 * TRACK_SECS as f32 - 0.15, "{seconds}");
    assert_level(&audio, SECOND_HZ, 2.5, 0.0);
    assert!((closing_peak(&audio) - LEVEL).abs() < 0.02);
}

#[test]
fn next_to_a_different_sample_rate_still_switches() {
    let tones = Tones::new("xfade-next-rates");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    play_queue(
        &engine,
        vec![
            tones.item("first", FIRST_HZ, LEVEL),
            tones.item_at_rate("second", SECOND_HZ, LEVEL, 48_000),
        ],
    );
    run_until(&engine, reached(500));

    engine.play_next().expect("next");
    capture.lock().unwrap().clear();
    run_until(&engine, stopped);

    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    assert!((closing_peak(&timeline(&capture)) - LEVEL).abs() < 0.02);
}

#[test]
fn cutting_trailing_silence_crossfades_straight_into_the_next_track() {
    let tones = Tones::new("xfade-trim");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    play_queue(&engine, two_tracks(&tones));
    run_until(&engine, reached(500));

    engine
        .skip_to_track_end(Duration::from_millis(u64::from(TRACK_SECS) * 1000 - 40))
        .expect("skip");
    capture.lock().unwrap().clear();
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    run_until(&engine, stopped);

    assert_length(&timeline(&capture), TRACK_SECS as f32);
}

#[test]
fn cutting_trailing_silence_before_a_different_sample_rate_still_moves_on() {
    let tones = Tones::new("xfade-trim-rate");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    play_queue(
        &engine,
        vec![
            tones.item("first", FIRST_HZ, LEVEL),
            tones.item_at_rate("second", SECOND_HZ, LEVEL, 48_000),
        ],
    );
    run_until(&engine, reached(500));

    engine
        .skip_to_track_end(Duration::from_millis(u64::from(TRACK_SECS) * 1000 - 40))
        .expect("skip");
    capture.lock().unwrap().clear();
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    run_until(&engine, stopped);

    // The capture is resampled to its own rate by the harness, so the length still holds.
    assert_length(&timeline(&capture), TRACK_SECS as f32);
}

#[test]
fn a_broken_next_file_does_not_cut_off_the_current_track() {
    let tones = Tones::new("xfade-broken");
    let (engine, capture) = capturing_engine(CROSSFADE_MS);
    let broken = tones.item("broken", SECOND_HZ, LEVEL);
    std::fs::write(&broken.uri, b"this is not audio").expect("corrupt the file");
    play_queue(&engine, vec![tones.item("first", FIRST_HZ, LEVEL), broken]);

    let events = run_until(&engine, stopped);

    assert_length(&timeline(&capture), TRACK_SECS as f32);
    assert!(events.iter().any(|e| matches!(e, PlayerEvent::Error(_))));
    assert_eq!(current_id(&engine).as_deref(), Some("broken"));
}

#[test]
fn seeking_after_a_broken_next_file_was_dropped_still_resumes() {
    let tones = Tones::new("xfade-broken-seek");
    let (engine, _capture) = capturing_engine(CROSSFADE_MS);
    let broken = tones.item("broken", SECOND_HZ, LEVEL);
    std::fs::write(&broken.uri, b"this is not audio").expect("corrupt the file");
    play_queue(&engine, vec![tones.item("first", FIRST_HZ, LEVEL), broken]);
    // By now the next file has been tried and given up on.
    run_until(&engine, reached(600));

    engine.seek(Duration::from_millis(100)).expect("seek back");
    run_until(&engine, reached(400));

    assert_eq!(current_id(&engine).as_deref(), Some("first"));
}

#[test]
fn the_signal_path_reports_the_crossfade_only_while_the_tracks_overlap() {
    let tones = Tones::new("xfade-badge");
    let (engine, _capture) = capturing_engine(CROSSFADE_MS);
    let crossfading = |e: &AudioEngine| {
        e.status_snapshot()
            .processing_stages
            .contains(&ProcessingStage::Crossfade)
    };
    play_queue(&engine, two_tracks(&tones));

    run_until(&engine, reached(500));
    assert!(!crossfading(&engine) && !engine.is_overlapping());
    run_until(&engine, on_track("second"));
    assert!(crossfading(&engine) && engine.is_overlapping());
    run_until(&engine, reached(1500));
    assert!(!crossfading(&engine) && !engine.is_overlapping());
    engine.stop().expect("stop");
}

#[test]
fn outside_an_overlap_the_mixer_passes_samples_through_untouched() {
    let tones = Tones::new("xfade-exact");
    let items = vec![tones.item("only", FIRST_HZ, LEVEL)];
    let play = |crossfade_ms| {
        let (engine, capture) = capturing_engine(crossfade_ms);
        limiter_off(&engine);
        play_queue(&engine, items.clone());
        // Past the compared range below.
        run_until(&engine, reached(2200));
        engine.stop().expect("stop");
        timeline(&capture)
    };

    let mixed = play(CROSSFADE_MS);
    let direct = play(0);

    // Skip the micro fade-in at the start and the plain fade-out at the end.
    let steady = RATE as usize / 2..2 * RATE as usize;
    assert_eq!(mixed[steady.clone()], direct[steady]);
}

#[test]
fn seeking_near_the_end_does_not_leave_the_next_track_quiet() {
    let tones = Tones::new("xfade-seek-near-end");
    // Long enough that half of it, the plain fade-out, covers the seek target.
    let (engine, capture) = capturing_engine(8000);
    play_queue(&engine, two_tracks(&tones));
    run_until(&engine, reached(300));

    engine.seek(Duration::from_millis(1500)).expect("seek");
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_eq!(current_id(&engine).as_deref(), Some("second"));
    let level = closing_peak(&audio);
    assert!(
        (level - LEVEL).abs() < 0.02,
        "second track played at {level}"
    );
}

#[test]
fn turning_crossfade_off_during_the_plain_fade_out_restores_the_volume() {
    let tones = Tones::new("xfade-off-mid-fade");
    let (engine, capture) = capturing_engine(4000);
    limiter_off(&engine);
    play_queue(
        &engine,
        vec![
            tones.item("first", FIRST_HZ, LEVEL),
            // A different sample rate is not mixed, so the first track fades out on its own.
            tones.item_at_rate("second", SECOND_HZ, LEVEL, 48_000),
        ],
    );
    run_until(&engine, reached(1600));

    engine.set_crossfade_duration_ms(0);
    run_until(&engine, on_track("second"));
    engine.stop().expect("stop");

    let audio = timeline(&capture);
    assert_level(&audio, FIRST_HZ, 2.8, LEVEL);
}

#[test]
fn a_track_shorter_than_the_crossfade_plays_half_of_itself_first() {
    let tones = Tones::new("xfade-short");
    let (engine, _capture) = capturing_engine(8000);
    play_queue(
        &engine,
        vec![
            tones.item_lasting("short", FIRST_HZ, LEVEL, 7),
            tones.item_lasting("long", SECOND_HZ, LEVEL, 16),
        ],
    );

    let mut left_at = Duration::ZERO;
    run_until(&engine, |e| {
        let moved_on = current_id(e).as_deref() == Some("long");
        if !moved_on {
            left_at = e.position().unwrap_or(left_at);
        }
        moved_on
    });

    assert!(
        left_at > Duration::from_millis(3300),
        "the next track took over {left_at:?} into a 7 s track"
    );
    engine.stop().expect("stop");
}

#[test]
fn skipping_to_a_short_track_does_not_fade_it_in_for_its_whole_length() {
    let tones = Tones::new("xfade-short-next");
    let (engine, capture) = capturing_engine(8000);
    play_queue(
        &engine,
        vec![
            tones.item_lasting("long", FIRST_HZ, LEVEL, 7),
            tones.item("short", SECOND_HZ, LEVEL),
        ],
    );
    run_until(&engine, reached(500));

    engine.play_next().expect("next");
    capture.lock().unwrap().clear();
    run_until(&engine, stopped);

    let audio = timeline(&capture);
    assert_level(&audio, SECOND_HZ, 2.0, LEVEL);
    assert_level(&audio, FIRST_HZ, 2.0, 0.0);
}

#[test]
fn a_loop_section_reaching_into_the_crossfade_stays_on_its_track() {
    let tones = Tones::new("xfade-section-loop");
    let (engine, _capture) = capturing_engine(CROSSFADE_MS);
    play_queue(&engine, two_tracks(&tones));
    run_until(&engine, reached(500));

    engine.set_section_loop(true);
    assert!(engine.has_section_loop());
    // The loop's end sits halfway into what would be the overlap.
    run_until(&engine, reached(2500));
    assert_eq!(current_id(&engine).as_deref(), Some("first"));
    engine.seek(Duration::from_millis(500)).expect("loop back");
    run_until(&engine, reached(2500));
    assert_eq!(current_id(&engine).as_deref(), Some("first"));

    engine.set_section_loop(false);
    assert!(!engine.has_section_loop());
    run_until(&engine, on_track("second"));
    engine.stop().expect("stop");
}
