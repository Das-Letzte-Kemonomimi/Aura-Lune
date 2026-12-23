use super::*;

#[test]
fn a_ramp_ends_at_full_progress_and_keeps_its_length() {
    let ramp = Ramp::new(Duration::from_millis(100), 10, 6..=100);
    assert_eq!(ramp.progress().count(), 10);
    assert_eq!(ramp.progress().last(), Some(1.0));
    assert_eq!(ramp.step, Duration::from_millis(10));
    assert_eq!(Ramp::new(Duration::ZERO, 10, 6..=100).progress().count(), 6);
}

#[test]
fn a_ramp_stops_when_its_step_says_so() {
    let mut seen = 0;
    let finished = MICRO_FADE.run(|_| {
        seen += 1;
        seen < 2
    });
    assert!(!finished);
    assert_eq!(seen, 2);
}
