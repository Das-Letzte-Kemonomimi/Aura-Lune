//! What the trimmer remembers about a track, and when it forgets it.

use super::*;

/// A trimmer that has skipped both ends of the track "a".
fn trimmed() -> SilenceTrimmer {
    SilenceTrimmer {
        track: Some(("a".to_string(), -60.0)),
        detection: Detection::Done(SilenceBounds {
            start_ms: 2_000,
            end_ms: Some(50_000),
        }),
        leading_done: true,
        overlapped: true,
        finished: true,
        loops_seen: 3,
        ..SilenceTrimmer::default()
    }
}

#[test]
fn a_track_that_starts_over_has_its_silence_skipped_again() {
    let mut trimmer = trimmed();

    trimmer.note_loops(4);

    assert!(!trimmer.leading_done);
    assert!(!trimmer.finished);
    assert!(
        !trimmer.overlapped,
        "the crossfade of the pass before is over"
    );
    assert_eq!(
        trimmer.audible_end_ms(),
        Some(50_000),
        "the file is the same one"
    );
}

#[test]
fn a_track_that_plays_on_keeps_what_was_skipped() {
    let mut trimmer = trimmed();

    trimmer.note_loops(3);

    assert!(trimmer.leading_done);
    assert!(trimmer.finished);
}

#[test]
fn another_track_does_not_count_as_starting_over() {
    let mut trimmer = trimmed();

    trimmer.reset(Some(("b".to_string(), -60.0)));
    trimmer.note_loops(3);

    assert!(!trimmer.finished);
    assert_eq!(trimmer.loops_seen, 3);
    assert_eq!(trimmer.audible_end_ms(), None);
}
