//! The thread that moves the listener's volume smoothly.

use super::fades::Ramp;
use super::*;
use std::sync::{Condvar, PoisonError};

#[derive(Debug, Clone, Copy)]
pub(super) struct FadeTarget {
    pub(super) start_vol: f64,
    pub(super) target_vol: f64,
    pub(super) duration: Duration,
    pub(super) gen_id: u64,
}

#[derive(Default)]
struct FaderState {
    target: Option<FadeTarget>,
    stop: bool,
}

/// What the fader and its worker share. The worker must not own [`FaderHandle`], or that would
/// never be dropped and the thread never end.
#[derive(Default)]
struct FaderShared {
    state: Mutex<FaderState>,
    cvar: Condvar,
}

struct FaderHandle {
    shared: Arc<FaderShared>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Drop for FaderHandle {
    fn drop(&mut self) {
        self.shared.state.lock_safe().stop = true;
        self.shared.cvar.notify_all();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// Persistent single-thread volume fader owned by [`AudioEngine`].
#[derive(Clone)]
pub(super) struct VolumeFader(Arc<FaderHandle>);

impl VolumeFader {
    pub(super) fn spawn(volume_el: gst::Element, fade_gen: Arc<AtomicU64>) -> Self {
        let shared = Arc::new(FaderShared::default());
        let worker_shared = Arc::clone(&shared);
        let thread = std::thread::Builder::new()
            .name("aura-volume-fader".into())
            .spawn(move || run_fades(&worker_shared, &volume_el, &fade_gen))
            .inspect_err(|e| warn!("Failed to start persistent volume fader thread: {e}"))
            .ok();
        Self(Arc::new(FaderHandle { shared, thread }))
    }

    pub(super) fn set_target(&self, target: Option<FadeTarget>) {
        self.0.shared.state.lock_safe().target = target;
        self.0.shared.cvar.notify_one();
    }
}

fn run_fades(shared: &FaderShared, volume_el: &gst::Element, fade_gen: &AtomicU64) {
    let is_idle = |state: &mut FaderState| !state.stop && state.target.is_none();
    loop {
        let target = {
            let mut state = shared
                .cvar
                .wait_while(shared.state.lock_safe(), is_idle)
                .unwrap_or_else(PoisonError::into_inner);
            if state.stop {
                return;
            }
            state.target.take()
        };
        let Some(target) = target else {
            continue;
        };
        let is_current = || fade_gen.load(Ordering::Relaxed) == target.gen_id;

        // 10 ms floor: the UI's "instant" mode asks for 15 ms, a click-free ramp that still feels immediate.
        let length = target
            .duration
            .clamp(Duration::from_millis(10), Duration::from_millis(500));
        let ramp = Ramp::new(length, 8, 4..=40);
        for t in ramp.progress() {
            if !is_current() {
                break;
            }
            // Smooth (cosine) S-curve: gentle acceleration and deceleration without jumps
            let factor = (1.0 - (t * std::f64::consts::PI).cos()) * 0.5;
            let level = target.start_vol + (target.target_vol - target.start_vol) * factor;
            volume_el.set_property("volume", level);

            let (mut state, _) = shared
                .cvar
                .wait_timeout_while(shared.state.lock_safe(), ramp.step, is_idle)
                .unwrap_or_else(PoisonError::into_inner);
            if !is_idle(&mut state) {
                break;
            }
        }
        if is_current() {
            volume_el.set_property("volume", target.target_vol);
        }
    }
}

#[cfg(test)]
#[path = "volume_fader_test.rs"]
mod tests;
