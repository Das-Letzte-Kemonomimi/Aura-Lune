//! Live analyser behind the visualizers and level meters.
//!
//! A pad probe after the last effect copies the audio into a lock-free ring (`tap`). A thread of
//! its own keeps the last seconds (`history`) and 60 times a second (15 when slowed down) measures
//! the audio around the position the listener hears (`frame`). The probe runs ahead of the listener
//! by the output buffer, so the audio on both sides of that position is already there and the
//! picture does not lag behind. Without a receiver nothing is copied and the thread sleeps.

mod frame;
mod history;
mod loudness;
mod scope;
mod tap;

pub use frame::{FrameAnalyser, VisualFrame};
pub use history::{Located, SampleHistory};
pub use loudness::Loudness;
pub use scope::{SCOPE_POINTS, SCOPE_SECS, ScopeTrace};

use crate::sync::LockExt;
use gst::prelude::*;
use gstreamer as gst;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant};
use tracing::warn;

/// Time between two frames while the position moves.
const FRAME_INTERVAL: Duration = Duration::from_nanos(1_000_000_000 / 60);
/// The same when slowed down. Longer than 100 ms would leave gaps in the peaks and the loudness.
const SLOW_FRAME_INTERVAL: Duration = Duration::from_nanos(1_000_000_000 / 15);
/// Time between two looks at the position while it stands still.
const IDLE_INTERVAL: Duration = Duration::from_millis(50);
/// Frames show this much ahead of the position, about the time they need to reach the screen.
const DISPLAY_LEAD_SECS: f64 = 0.016;
/// After this long without audio at the position the picture is cleared.
const CLEAR_AFTER: Duration = Duration::from_millis(250);
/// The stored audio is freed this long after the last receiver left.
const FREE_AFTER: Duration = Duration::from_secs(5);

/// Receives every frame on the analyser thread. Must not block.
pub type VisualFrameSink = Arc<dyn Fn(&VisualFrame) + Send + Sync>;

#[derive(Default)]
struct Control {
    sink: Option<VisualFrameSink>,
    stop: bool,
}

#[derive(Default)]
struct Shared {
    control: Mutex<Control>,
    changed: Condvar,
    /// Mirrors `control.sink.is_some()` for the pad probe.
    enabled: Arc<AtomicBool>,
    slow: AtomicBool,
}

/// Owner of the analyser thread, which ends when this is dropped.
pub(crate) struct Analyser {
    shared: Arc<Shared>,
}

impl Analyser {
    /// Analyses the audio that leaves `pad`, at the position of `pipeline`.
    pub(crate) fn spawn(pad: &gst::Pad, pipeline: &gst::Pipeline) -> Self {
        let shared = Arc::new(Shared::default());
        let reader = tap::install(pad, Arc::clone(&shared.enabled));
        let pipeline = pipeline.downgrade();
        let worker_shared = Arc::clone(&shared);
        let spawned = std::thread::Builder::new()
            .name("auralune-analyser".into())
            .spawn(move || run(&worker_shared, reader, &pipeline));
        if let Err(e) = spawned {
            warn!("Failed to start the analyser thread: {e}");
        }
        Self { shared }
    }

    pub(crate) fn set_sink(&self, sink: Option<VisualFrameSink>) {
        self.shared.enabled.store(sink.is_some(), Ordering::Relaxed);
        self.shared.control.lock_safe().sink = sink;
        self.shared.changed.notify_one();
    }

    pub(crate) fn set_slow(&self, slow: bool) {
        self.shared.slow.store(slow, Ordering::Relaxed);
    }
}

impl Drop for Analyser {
    fn drop(&mut self) {
        self.shared.enabled.store(false, Ordering::Relaxed);
        let mut control = self.shared.control.lock_safe();
        control.stop = true;
        control.sink = None;
        self.shared.changed.notify_one();
    }
}

/// The current receiver, waiting for one when there is none. `None` when the analyser is dropped.
fn wait_for_sink(shared: &Shared, history: &mut SampleHistory) -> Option<VisualFrameSink> {
    let mut control = shared.control.lock_safe();
    let mut is_freed = false;
    loop {
        if control.stop {
            return None;
        }
        if let Some(sink) = &control.sink {
            return Some(Arc::clone(sink));
        }
        if is_freed {
            control = shared
                .changed
                .wait(control)
                .unwrap_or_else(PoisonError::into_inner);
            continue;
        }
        let (guard, timeout) = shared
            .changed
            .wait_timeout(control, FREE_AFTER)
            .unwrap_or_else(PoisonError::into_inner);
        control = guard;
        if timeout.timed_out() {
            *history = SampleHistory::default();
            is_freed = true;
        }
    }
}

fn run(shared: &Shared, mut reader: tap::Reader, pipeline: &gst::glib::WeakRef<gst::Pipeline>) {
    let mut history = SampleHistory::default();
    let mut analyser = FrameAnalyser::default();
    let mut last_position = None;
    let mut last_audio = Instant::now();
    let mut is_clear = true;
    while let Some(sink) = wait_for_sink(shared, &mut history) {
        let started = Instant::now();
        reader.drain_into(&mut history);
        let position = pipeline
            .upgrade()
            .and_then(|pipeline| pipeline.query_position::<gst::ClockTime>());
        let is_moving = position.is_some() && position != last_position;
        last_position = position;
        let frame = position.filter(|_| is_moving).and_then(|position| {
            let heard = position.nseconds() as f64 / 1e9;
            analyser.analyse(&history, heard + DISPLAY_LEAD_SECS)
        });
        if let Some(frame) = frame {
            sink(&frame);
            last_audio = started;
            is_clear = false;
        } else if !is_clear && last_audio.elapsed() >= CLEAR_AFTER {
            sink(&VisualFrame::SILENT);
            is_clear = true;
        }
        // A sink may report its position in steps, so one unchanged position is not a standstill.
        let frame_interval = if shared.slow.load(Ordering::Relaxed) {
            SLOW_FRAME_INTERVAL
        } else {
            FRAME_INTERVAL
        };
        let interval = if is_moving || !is_clear {
            frame_interval
        } else {
            frame_interval.max(IDLE_INTERVAL)
        };
        std::thread::sleep(interval.saturating_sub(started.elapsed()));
    }
}
