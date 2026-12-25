use super::*;

#[test]
fn progress_is_paced() {
    let mut pace = ProgressPace::default();
    let start = Instant::now();
    let just_before = PROGRESS_INTERVAL - Duration::from_millis(1);

    assert!(pace.is_due(start), "the first event is always sent");
    assert!(!pace.is_due(start));
    assert!(!pace.is_due(start + just_before));
    assert!(pace.is_due(start + PROGRESS_INTERVAL));
    // Counted from the last event that was sent, not from the ones held back.
    assert!(!pace.is_due(start + PROGRESS_INTERVAL + just_before));
    assert!(pace.is_due(start + PROGRESS_INTERVAL * 2));
}
