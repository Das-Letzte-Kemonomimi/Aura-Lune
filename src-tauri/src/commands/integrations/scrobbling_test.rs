use super::listen_time;

const NOW: u64 = 1_800_000_000;

#[test]
fn a_repeated_listen_keeps_the_time_it_was_heard_at() {
    assert_eq!(listen_time(Some(NOW - 240), NOW), NOW - 240);
}

#[test]
fn a_missing_or_future_time_becomes_now() {
    assert_eq!(listen_time(None, NOW), NOW);
    let milliseconds = NOW * 1000;
    assert_eq!(listen_time(Some(milliseconds), NOW), NOW);
}
