use domain::bookmark::{clamp_resume_position_ms, RESUME_END_MARGIN_MS};

#[test]
fn a_position_inside_the_track_is_kept() {
    assert_eq!(clamp_resume_position_ms(30_000, 180_000), 30_000);
    assert_eq!(clamp_resume_position_ms(0, 180_000), 0);
}

#[test]
fn a_position_at_or_past_the_end_stops_a_margin_before_it() {
    let last = 180_000 - RESUME_END_MARGIN_MS;
    assert_eq!(clamp_resume_position_ms(180_000, 180_000), last);
    assert_eq!(clamp_resume_position_ms(900_000, 180_000), last);
    assert_eq!(clamp_resume_position_ms(last, 180_000), last);
}

#[test]
fn a_track_shorter_than_the_margin_starts_from_the_beginning() {
    assert_eq!(clamp_resume_position_ms(300, 400), 0);
    assert_eq!(clamp_resume_position_ms(5_000, RESUME_END_MARGIN_MS), 0);
}

#[test]
fn an_unknown_duration_leaves_the_position_alone() {
    assert_eq!(clamp_resume_position_ms(42_000, 0), 42_000);
}
