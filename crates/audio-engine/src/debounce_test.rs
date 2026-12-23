use super::*;
use std::sync::mpsc;

const QUIET: Duration = Duration::from_millis(40);
const LONG: Duration = Duration::from_secs(5);

#[test]
fn a_burst_runs_only_its_last_job() {
    let debouncer = Debouncer::new("test-debounce");
    let (tx, rx) = mpsc::channel();
    for n in 0..20 {
        let tx = tx.clone();
        debouncer.schedule(QUIET, move || {
            let _ = tx.send(n);
        });
    }
    assert_eq!(rx.recv_timeout(LONG), Ok(19));
    assert!(rx.recv_timeout(QUIET * 3).is_err());

    debouncer.schedule(QUIET, move || {
        let _ = tx.send(100);
    });
    assert_eq!(rx.recv_timeout(LONG), Ok(100), "the worker stays available");
}

#[test]
fn dropping_ends_the_worker_and_discards_the_waiting_job() {
    let debouncer = Debouncer::new("test-debounce");
    let shared = Arc::downgrade(&debouncer.shared);
    let (tx, rx) = mpsc::channel::<()>();
    debouncer.schedule(LONG, move || {
        let _ = tx.send(());
    });
    drop(debouncer);
    assert!(rx.recv().is_err());
    assert!(shared.upgrade().is_none(), "the worker has let go of it");
}

#[test]
fn a_job_may_drop_the_last_handle() {
    let debouncer = Arc::new(Debouncer::new("test-debounce"));
    let shared = Arc::downgrade(&debouncer.shared);
    let (tx, rx) = mpsc::channel();
    let (go, wait) = mpsc::channel::<()>();
    let owned = Arc::clone(&debouncer);
    debouncer.schedule(Duration::ZERO, move || {
        let _ = wait.recv();
        drop(owned);
        let _ = tx.send(());
    });
    drop(debouncer);
    let _ = go.send(());
    assert_eq!(rx.recv_timeout(LONG), Ok(()));
    let deadline = Instant::now() + LONG;
    while shared.upgrade().is_some() {
        assert!(Instant::now() < deadline, "the worker never ended");
        std::thread::yield_now();
    }
}
