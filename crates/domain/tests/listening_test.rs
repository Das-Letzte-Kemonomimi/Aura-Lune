use domain::listening::{
    EndReason, FLUSH_EVERY_MS, ListeningTracker, MAX_TICK_GAP_MS, PlayUpdate, PlaybackSample,
    classify_end, completed_position_ms, outro_ms, play_threshold_ms,
};
use domain::queue::LoopMode;

const TICK_MS: u64 = 100;

fn sample(
    item: &str,
    track_id: i64,
    now_ms: u64,
    position_ms: u64,
    playing: bool,
) -> PlaybackSample {
    PlaybackSample {
        now_ms,
        wall_secs: 1_700_000_000 + (now_ms / 1000) as i64,
        utc_offset_min: 60,
        queue_item_id: Some(item.to_string()),
        track_id: Some(track_id),
        position_ms,
        duration_ms: 200_000,
        playing,
        shuffle: false,
        loop_mode: LoopMode::None,
        dsp_engine: "Bypass".into(),
        tempo_ratio: 1.0,
        pitch_semitones: 0.0,
        eq_enabled: false,
        stems_active: false,
        outro_ms: 0,
    }
}

/// Drives the tracker for `ms` of playback with ticks of 100 ms, advancing position and clock.
fn play_for(
    tracker: &mut ListeningTracker,
    item: &str,
    track_id: i64,
    start_now: u64,
    start_pos: u64,
    ms: u64,
) -> (u64, u64, Vec<PlayUpdate>) {
    let mut out = Vec::new();
    let (mut now, mut pos) = (start_now, start_pos);
    for _ in 0..(ms / TICK_MS) {
        now += TICK_MS;
        pos += TICK_MS;
        out.extend(tracker.on_sample(&sample(item, track_id, now, pos, true)));
    }
    (now, pos, out)
}

#[test]
fn threshold_is_fifteen_seconds_or_half_of_a_short_track() {
    assert_eq!(play_threshold_ms(200_000), 15_000);
    assert_eq!(play_threshold_ms(20_000), 10_000);
    assert_eq!(play_threshold_ms(0), 15_000);
}

#[test]
fn completed_position_uses_the_larger_of_tail_and_ninety_percent() {
    assert_eq!(completed_position_ms(200_000), 190_000);
    assert_eq!(completed_position_ms(60_000), 54_000);
    assert_eq!(completed_position_ms(0), 0);
}

#[test]
fn classify_end_table() {
    // (end position, listened, duration, expected)
    let cases = [
        (195_000, 195_000, 200_000, EndReason::Completed),
        (190_000, 10_000, 200_000, EndReason::Completed),
        (5_000, 5_000, 200_000, EndReason::Skipped),
        (29_000, 29_000, 200_000, EndReason::Skipped),
        (30_000, 30_000, 200_000, EndReason::Stopped),
        (80_000, 80_000, 200_000, EndReason::Stopped),
        // Short track: half of 20 s is 10 s.
        (9_000, 9_000, 20_000, EndReason::Skipped),
        (11_000, 11_000, 20_000, EndReason::Stopped),
        // Unknown duration is never completed or skipped.
        (50_000, 50_000, 0, EndReason::Stopped),
    ];
    for (pos, listened, dur, expected) in cases {
        assert_eq!(
            classify_end(pos, listened, dur),
            expected,
            "{pos}/{listened}/{dur}"
        );
    }
}

/// Plays a track up to `left_at`, moves to another one and returns how the first play ended.
fn end_reason_after_leaving(duration_ms: u64, outro: u64, left_at: u64) -> EndReason {
    let mut t = ListeningTracker::new();
    for position in (0..=left_at).step_by(TICK_MS as usize) {
        t.on_sample(&PlaybackSample {
            duration_ms,
            outro_ms: outro,
            ..sample("a", 1, position, position, true)
        });
    }
    t.on_sample(&sample("b", 2, left_at + TICK_MS, 0, true))
        .iter()
        .find_map(|update| update.end)
        .map(|end| end.reason)
        .expect("the first play ended")
}

#[test]
fn the_outro_is_the_trailing_silence_plus_the_crossfade() {
    assert_eq!(outro_ms(200_000, 0, None), 0);
    assert_eq!(outro_ms(200_000, 8_000, None), 8_000);
    assert_eq!(outro_ms(200_000, 8_000, Some(180_000)), 28_000);
    // A crossfade never takes more than half a track.
    assert_eq!(outro_ms(10_000, 8_000, None), 5_000);
}

#[test]
fn a_track_the_player_leaves_early_by_itself_is_completed() {
    // 8 s crossfade on a 60 s track: the next one takes over at 52 s.
    let crossfade = outro_ms(60_000, 8_000, None);
    assert_eq!(
        end_reason_after_leaving(60_000, crossfade, 51_800),
        EndReason::Completed
    );
    // 20 s of trailing silence cut from a 100 s track.
    let silence = outro_ms(100_000, 0, Some(80_000));
    assert_eq!(
        end_reason_after_leaving(100_000, silence, 80_000),
        EndReason::Completed
    );
    // Playing to the end, the same place is not the end.
    assert_eq!(
        end_reason_after_leaving(60_000, 0, 51_800),
        EndReason::Stopped
    );
    // Leaving well before the crossfade is not completion either.
    assert_eq!(
        end_reason_after_leaving(60_000, crossfade, 40_000),
        EndReason::Stopped
    );
}

#[test]
fn flushes_every_five_seconds_and_marks_the_play_counted_once() {
    let mut t = ListeningTracker::new();
    t.on_sample(&sample("a", 1, 0, 0, true));
    let (_, _, updates) = play_for(&mut t, "a", 1, 0, 0, 20_000);

    let counted: Vec<_> = updates.iter().filter(|u| u.became_counted).collect();
    assert_eq!(counted.len(), 1);
    assert_eq!(counted[0].listened_ms, 15_000);
    assert!(counted[0].counted && counted[0].end.is_none());

    // 5 s, 10 s, 15 s (counted), 20 s.
    let listened: Vec<_> = updates.iter().map(|u| u.listened_ms).collect();
    assert_eq!(listened, vec![5_000, 10_000, 15_000, 20_000]);
    assert!(updates.iter().all(|u| u.play_key == updates[0].play_key));
    assert_eq!(updates[0].utc_offset_min, 60);
    assert_eq!(FLUSH_EVERY_MS, 5_000);
}

#[test]
fn paused_time_is_not_listened_and_counts_a_pause() {
    let mut t = ListeningTracker::new();
    t.on_sample(&sample("a", 1, 0, 0, true));
    let (now, pos, _) = play_for(&mut t, "a", 1, 0, 0, 3_000);
    let mut now = now;
    for _ in 0..100 {
        now += TICK_MS;
        assert!(t.on_sample(&sample("a", 1, now, pos, false)).is_empty());
    }
    let out = t.flush_all(EndReason::Interrupted, 1_700_000_100);
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].listened_ms, 3_000);
    assert_eq!(out[0].pause_count, 1);
    assert_eq!(
        out[0].end.map(|end| end.reason),
        Some(EndReason::Interrupted)
    );
    assert!(out[0].end.is_some_and(|end| end.at == 1_700_000_100));
}

#[test]
fn a_big_position_jump_is_a_seek_but_normal_progress_is_not() {
    let mut t = ListeningTracker::new();
    t.on_sample(&sample("a", 1, 0, 0, true));
    let (now, pos, _) = play_for(&mut t, "a", 1, 0, 0, 2_000);
    // Jump forward 60 s.
    t.on_sample(&sample("a", 1, now + TICK_MS, pos + 60_000, true));
    // A jump just inside the slack is not a seek.
    t.on_sample(&sample(
        "a",
        1,
        now + 2 * TICK_MS,
        pos + 60_000 + 2_000,
        true,
    ));
    let out = t.flush_all(EndReason::Interrupted, 1);
    assert_eq!(out[0].seek_count, 1);
}

#[test]
fn a_stalled_thread_credits_at_most_one_second() {
    let mut t = ListeningTracker::new();
    t.on_sample(&sample("a", 1, 0, 0, true));
    // 10-minute gap (suspend): position advanced a little.
    t.on_sample(&sample("a", 1, 600_000, 500, true));
    let out = t.flush_all(EndReason::Interrupted, 1);
    assert_eq!(out[0].listened_ms, MAX_TICK_GAP_MS);
}

#[test]
fn skipping_early_ends_the_event_as_skipped_without_counting() {
    let mut t = ListeningTracker::new();
    t.on_sample(&sample("a", 1, 0, 0, true));
    let (now, pos, updates) = play_for(&mut t, "a", 1, 0, 0, 4_000);
    assert!(updates.is_empty());
    let out = t.on_sample(&sample("b", 2, now + TICK_MS, 0, true));
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].track_id, 1);
    assert_eq!(out[0].end.map(|end| end.reason), Some(EndReason::Skipped));
    assert_eq!(out[0].end.map(|end| end.position_ms), Some(pos));
    assert!(!out[0].counted);
}

#[test]
fn reaching_the_end_then_advancing_is_completed() {
    let mut t = ListeningTracker::new();
    t.on_sample(&sample("a", 1, 0, 174_000, true));
    let (now, _, _) = play_for(&mut t, "a", 1, 0, 174_000, 16_000);
    let out = t.on_sample(&sample("b", 2, now + TICK_MS, 0, true));
    let finished = out
        .iter()
        .find(|u| u.end.is_some())
        .expect("finished update");
    assert_eq!(
        finished.end.map(|end| end.reason),
        Some(EndReason::Completed)
    );
    assert!(finished.counted);
}

#[test]
fn a_loop_restart_completes_the_event_and_opens_a_new_one() {
    let mut t = ListeningTracker::new();
    t.on_sample(&sample("a", 1, 0, 190_000, true));
    let (now, _, _) = play_for(&mut t, "a", 1, 0, 190_000, 9_000);
    // Same item jumps back to the start (loop one).
    let out = t.on_sample(&sample("a", 1, now + TICK_MS, 500, true));
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].end.map(|end| end.reason), Some(EndReason::Completed));
    assert_eq!(out[0].seek_count, 0);
    let first_key = out[0].play_key.clone();

    let (_, _, later) = play_for(&mut t, "a", 1, now + TICK_MS, 500, 6_000);
    assert!(!later.is_empty());
    assert!(later.iter().all(|u| u.play_key != first_key));
}

#[test]
fn seeking_back_in_the_middle_is_not_a_loop() {
    let mut t = ListeningTracker::new();
    t.on_sample(&sample("a", 1, 0, 100_000, true));
    let (now, _, _) = play_for(&mut t, "a", 1, 0, 100_000, 6_000);
    let out = t.on_sample(&sample("a", 1, now + TICK_MS, 500, true));
    assert!(out.iter().all(|u| u.end.is_none()));
    let tail = t.flush_all(EndReason::Interrupted, 1);
    assert_eq!(tail[0].seek_count, 1);
}

#[test]
fn losing_the_library_track_ends_the_event() {
    let mut t = ListeningTracker::new();
    t.on_sample(&sample("a", 1, 0, 0, true));
    let (now, _, _) = play_for(&mut t, "a", 1, 0, 0, 40_000);
    let mut stream = sample("radio", 0, now + TICK_MS, 0, true);
    stream.track_id = None;
    let out = t.on_sample(&stream);
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].end.map(|end| end.reason), Some(EndReason::Stopped));
    assert!(t.flush_all(EndReason::Interrupted, 1).is_empty());
}

#[test]
fn a_track_that_never_played_produces_no_event() {
    let mut t = ListeningTracker::new();
    let mut now = 0;
    for _ in 0..50 {
        assert!(t.on_sample(&sample("a", 1, now, 0, false)).is_empty());
        now += TICK_MS;
    }
    assert!(t.on_sample(&sample("b", 2, now, 0, false)).is_empty());
    assert!(t.flush_all(EndReason::Interrupted, 1).is_empty());
}

#[test]
fn context_follows_the_latest_sample() {
    let mut t = ListeningTracker::new();
    t.on_sample(&sample("a", 1, 0, 0, true));
    let mut now = 0;
    let mut pos = 0;
    for _ in 0..10 {
        now += TICK_MS;
        pos += TICK_MS;
        let mut s = sample("a", 1, now, pos, true);
        s.shuffle = true;
        s.loop_mode = LoopMode::Queue;
        s.tempo_ratio = 1.25;
        s.eq_enabled = true;
        s.stems_active = true;
        t.on_sample(&s);
    }
    let out = t.flush_all(EndReason::Interrupted, 1);
    assert!(out[0].shuffle && out[0].eq_enabled && out[0].stems_active);
    assert_eq!(out[0].loop_mode, LoopMode::Queue);
    assert!((out[0].tempo_ratio - 1.25).abs() < 1e-9);
}

#[test]
fn play_keys_are_unique_across_events() {
    let mut t = ListeningTracker::new();
    let mut keys = std::collections::HashSet::new();
    let mut now = 0;
    for id in 1..=20_i64 {
        let item = format!("item-{id}");
        t.on_sample(&sample(&item, id, now, 0, true));
        let (n, _, _) = play_for(&mut t, &item, id, now, 0, 1_000);
        now = n;
        for u in t.flush_all(EndReason::Interrupted, 1) {
            assert!(keys.insert(u.play_key));
        }
    }
    assert_eq!(keys.len(), 20);
}
