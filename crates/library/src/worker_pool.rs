//! Dedicated bounded worker pool shared by the scanner passes.
//!
//! Runs on dedicated OS threads (instead of Tokio's shared blocking pool) so heavy tag reads on
//! 50k+ libraries never starve playback, waveform extraction, or IPC handlers.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tokio::sync::mpsc;

/// Number of scanned tracks written to the database per transaction.
pub(crate) const SCAN_DB_BATCH_SIZE: usize = 256;

static WORKER_INIT_HOOK: OnceLock<fn()> = OnceLock::new();

/// Registers a callback invoked at the start of every scan worker thread (for example, to lower
/// thread scheduling priority via the host's platform façade).
pub fn set_worker_init_hook(hook: fn()) {
    let _ = WORKER_INIT_HOOK.set(hook);
}

/// Maximum number of concurrent scan worker threads: leaves at least one core free for playback
/// and UI responsiveness, capped at 4.
pub(crate) fn scan_worker_parallelism() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .saturating_sub(1)
        .clamp(1, 4)
}

/// Runs a dedicated bounded pool of worker threads over `items` and streams each non-`None`
/// result into `tx`. Stops promptly once the receiver is gone or `cancel` is set.
pub(crate) async fn run_blocking_worker_pool<I, O, F>(items: Vec<I>, work: F, tx: mpsc::Sender<O>)
where
    I: Send + 'static,
    O: Send + 'static,
    F: Fn(I) -> Option<O> + Send + Sync + 'static,
{
    run_blocking_worker_pool_with_cancel(items, work, tx, None).await;
}

/// Variant of [`run_blocking_worker_pool`] that also stops promptly when `cancel` turns `true`.
pub(crate) async fn run_blocking_worker_pool_with_cancel<I, O, F>(
    items: Vec<I>,
    work: F,
    tx: mpsc::Sender<O>,
    cancel: Option<Arc<AtomicBool>>,
) where
    I: Send + 'static,
    O: Send + 'static,
    F: Fn(I) -> Option<O> + Send + Sync + 'static,
{
    if items.is_empty()
        || tx.is_closed()
        || cancel.as_ref().is_some_and(|c| c.load(Ordering::Acquire))
    {
        drop(tx);
        return;
    }

    let parallelism = scan_worker_parallelism().min(items.len());
    let queue = Arc::new(Mutex::new(items.into_iter()));
    let work = Arc::new(work);
    let mut handles = Vec::with_capacity(parallelism);

    for idx in 0..parallelism {
        let queue = Arc::clone(&queue);
        let work = Arc::clone(&work);
        let tx = tx.clone();
        let cancel = cancel.clone();
        let spawned = std::thread::Builder::new()
            .name(format!("auralune-scan-{idx}"))
            .spawn(move || {
                if let Some(hook) = WORKER_INIT_HOOK.get() {
                    hook();
                }
                loop {
                    if tx.is_closed() || cancel.as_ref().is_some_and(|c| c.load(Ordering::Acquire))
                    {
                        break;
                    }
                    let next = queue.lock().unwrap_or_else(|e| e.into_inner()).next();
                    let Some(item) = next else {
                        break;
                    };
                    if let Some(output) = work(item) {
                        if tx.blocking_send(output).is_err() {
                            break;
                        }
                    }
                }
            });
        if let Ok(handle) = spawned {
            handles.push(handle);
        }
    }
    drop(tx);

    let _ = tokio::task::spawn_blocking(move || {
        for handle in handles {
            let _ = handle.join();
        }
    })
    .await;
}

#[cfg(test)]
#[path = "worker_pool_test.rs"]
mod tests;
