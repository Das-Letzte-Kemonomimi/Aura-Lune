//! A background thread at the lowest CPU priority that looks for work now and then, and can be
//! paused by the listener.

use audio_engine::sync::LockExt;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};
use std::time::Duration;
use tracing::warn;

/// Leaves startup (library check, covers) alone.
const STARTUP_DELAY: Duration = Duration::from_secs(20);
/// How often to look for work when nothing wakes the worker.
const IDLE_CHECK: Duration = Duration::from_secs(5 * 60);

pub struct IdleWorker {
    name: &'static str,
    enabled: AtomicBool,
    running: AtomicBool,
    waker: SyncSender<()>,
    wakes: Mutex<Option<Receiver<()>>>,
}

impl IdleWorker {
    pub fn new(name: &'static str, enabled: bool) -> Self {
        let (waker, wakes) = sync_channel(1);
        Self {
            name,
            enabled: AtomicBool::new(enabled),
            running: AtomicBool::new(false),
            waker,
            wakes: Mutex::new(Some(wakes)),
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::Relaxed);
    }

    /// Whether a pass is working on something right now.
    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }

    pub fn set_running(&self, running: bool) {
        self.running.store(running, Ordering::Relaxed);
    }

    /// Looks for work now.
    pub fn wake(&self) {
        // A full channel means a wake-up is already waiting.
        let _ = self.waker.try_send(());
    }

    /// Starts the thread, which runs `pass` at every check while enabled. Later calls do nothing.
    pub fn start(&self, mut pass: impl FnMut() + Send + 'static) {
        let Some(wakes) = self.wakes.lock_safe().take() else {
            return;
        };
        let spawned = std::thread::Builder::new()
            .name(self.name.to_string())
            .spawn(move || {
                // Decoding and the audio threads always win.
                crate::platform::env::lower_current_thread_priority();
                let mut wait = STARTUP_DELAY;
                loop {
                    // A timeout and a wake-up both mean: look for work.
                    let _ = wakes.recv_timeout(wait);
                    wait = IDLE_CHECK;
                    pass();
                }
            });
        if let Err(e) = spawned {
            warn!("Could not start the {} thread: {e}", self.name);
        }
    }
}
