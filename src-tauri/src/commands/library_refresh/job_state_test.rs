//! Who may start a library job, and which cancel it hears.

use super::*;
use std::time::Duration;

#[tokio::test]
async fn a_second_job_is_refused_while_the_first_waits_for_a_silent_one() {
    let job = LibraryJobState::default();
    // Folder watching holds the lock without showing progress.
    let silent = job.lock.lock().await;
    let first = job.begin();
    tokio::pin!(first);
    let waiting = tokio::time::timeout(Duration::from_millis(20), &mut first).await;
    assert!(waiting.is_err(), "the first job waits for the silent one");

    assert!(job.begin().await.is_err());

    drop(silent);
    drop(first.await.expect("the first job starts"));
    assert!(job.begin().await.is_ok(), "the place is free again");
}

#[tokio::test]
async fn a_cancel_while_the_job_prepares_is_kept() {
    let job = LibraryJobState::default();
    let _guard = job.begin().await.expect("begin");

    assert!(job.request_cancel());

    assert!(job.reset_cancel().load(Ordering::Acquire));
}

#[tokio::test]
async fn a_cancel_left_over_does_not_stop_the_next_job() {
    let job = LibraryJobState::default();
    job.cancel.store(true, Ordering::Release);
    assert!(!job.reset_cancel().load(Ordering::Acquire), "a silent job");

    job.cancel.store(true, Ordering::Release);
    let _guard = job.begin().await.expect("begin");
    assert!(!job.reset_cancel().load(Ordering::Acquire));
}

#[tokio::test]
async fn a_job_dropped_halfway_no_longer_counts_as_running() {
    let job = LibraryJobState::default();
    let guard = job.begin().await.expect("begin");
    job.store(&LibraryRefreshProgressDto {
        running: true,
        phase: "walking".to_string(),
        processed: 1,
        total: 2,
    });

    drop(guard);

    assert!(!job.current().running);
    assert!(!job.request_cancel());
}
