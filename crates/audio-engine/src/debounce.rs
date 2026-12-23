//! Runs only the newest of a burst of jobs, once the burst is over, on one persistent thread.

use crate::sync::LockExt;
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tracing::warn;

type Job = Box<dyn FnOnce() + Send>;

#[derive(Default)]
struct State {
    pending: Option<(Instant, Job)>,
    stop: bool,
}

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    changed: Condvar,
}

/// The worker starts with the first job and ends when the debouncer is dropped. A job that is
/// still waiting then is discarded.
pub(crate) struct Debouncer {
    name: &'static str,
    shared: Arc<Shared>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl Debouncer {
    pub(crate) fn new(name: &'static str) -> Self {
        Self {
            name,
            shared: Arc::default(),
            worker: Mutex::new(None),
        }
    }

    /// Runs `job` after `quiet` unless another one is scheduled before that.
    pub(crate) fn schedule(&self, quiet: Duration, job: impl FnOnce() + Send + 'static) {
        let replaced = {
            let mut state = self.shared.state.lock_safe();
            state
                .pending
                .replace((Instant::now() + quiet, Box::new(job)))
        };
        // Dropped outside the lock: a job may own whatever it works on.
        drop(replaced);
        self.shared.changed.notify_one();

        let mut worker = self.worker.lock_safe();
        if worker.is_some() {
            return;
        }
        let shared = Arc::clone(&self.shared);
        match std::thread::Builder::new()
            .name(self.name.into())
            .spawn(move || run(&shared))
        {
            Ok(handle) => *worker = Some(handle),
            Err(e) => warn!("Failed to start the {} thread: {e}", self.name),
        }
    }
}

impl Drop for Debouncer {
    fn drop(&mut self) {
        let discarded = {
            let mut state = self.shared.state.lock_safe();
            state.stop = true;
            state.pending.take()
        };
        drop(discarded);
        self.shared.changed.notify_one();
        let worker = self.worker.lock_safe().take();
        if let Some(worker) = worker {
            // The last owner can be a job itself; a thread cannot wait for its own end.
            if worker.thread().id() != std::thread::current().id() {
                let _ = worker.join();
            }
        }
    }
}

fn run(shared: &Shared) {
    let mut state = shared.state.lock_safe();
    while !state.stop {
        let Some((due, _)) = &state.pending else {
            state = shared
                .changed
                .wait(state)
                .unwrap_or_else(PoisonError::into_inner);
            continue;
        };
        let left = due.saturating_duration_since(Instant::now());
        if !left.is_zero() {
            state = shared
                .changed
                .wait_timeout(state, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
            continue;
        }
        let job = state.pending.take();
        drop(state);
        if let Some((_, job)) = job {
            job();
        }
        state = shared.state.lock_safe();
    }
}

#[cfg(test)]
#[path = "debounce_test.rs"]
mod tests;
