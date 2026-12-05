//! Bounded `spawn_blocking` worker pool shared by the scanner passes.

use std::sync::Arc;
use tokio::sync::{mpsc, Semaphore};
use tokio::task::JoinSet;

/// Number of scanned tracks written to the database per transaction.
pub(crate) const SCAN_DB_BATCH_SIZE: usize = 256;

/// Runs a bounded pool of `spawn_blocking` workers over `items` and streams each
/// non-`None` result into `tx`, keeping at most `2 * parallelism` tasks in flight.
/// Stops taking new items once the receiver is gone.
pub(crate) async fn run_blocking_worker_pool<I, O, F>(items: Vec<I>, work: F, tx: mpsc::Sender<O>)
where
    I: Send + 'static,
    O: Send + 'static,
    F: Fn(I) -> Option<O> + Send + Sync + 'static,
{
    let parallelism = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .min(8);
    let sem = Arc::new(Semaphore::new(parallelism));
    let work = Arc::new(work);
    let mut join_set: JoinSet<()> = JoinSet::new();

    for item in items {
        let Ok(permit) = sem.clone().acquire_owned().await else {
            break;
        };
        // Checked after the wait for a permit: the consumer may have failed meanwhile.
        if tx.is_closed() {
            break;
        }
        let work = Arc::clone(&work);
        let tx = tx.clone();
        join_set.spawn_blocking(move || {
            let _permit = permit;
            if let Some(output) = work(item) {
                let _ = tx.blocking_send(output);
            }
        });
        while join_set.len() >= parallelism * 2 {
            let _ = join_set.join_next().await;
        }
    }
    while join_set.join_next().await.is_some() {}
    drop(tx);
}

#[cfg(test)]
#[path = "worker_pool_test.rs"]
mod tests;
