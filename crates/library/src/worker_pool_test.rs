use super::run_blocking_worker_pool;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use tokio::sync::mpsc;

#[tokio::test]
async fn test_pool_does_no_work_once_the_receiver_is_gone() {
    let (tx, rx) = mpsc::channel::<usize>(1);
    drop(rx);
    let calls = Arc::new(AtomicUsize::new(0));
    let counter = calls.clone();

    run_blocking_worker_pool(
        (0..100).collect(),
        move |item| {
            counter.fetch_add(1, Ordering::SeqCst);
            Some(item)
        },
        tx,
        None,
    )
    .await;

    assert_eq!(calls.load(Ordering::SeqCst), 0);
}
