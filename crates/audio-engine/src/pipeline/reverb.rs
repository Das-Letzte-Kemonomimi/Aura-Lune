//! The reverb element: its parameters, and linking it only while it is on.

use super::*;

/// How long a reverb switch waits for the audio thread to relink the element. When the time is up
/// the switch still happens, as soon as the output takes audio again.
/// Covers the longest usual buffer, a FLAC block of about 93 ms.
const RELINK_WAIT: Duration = Duration::from_millis(250);
/// The same while paused, when the audio thread mostly stands still.
const RELINK_WAIT_PAUSED: Duration = Duration::from_millis(20);

impl AudioEngine {
    /// Sets the reverb parameters, dynamically linking or unlinking `freeverb` between `queue_sink`
    /// and `equalizer_10bands` via an `IDLE` pad probe when enabled state changes.
    pub fn set_reverb_params(
        &self,
        enabled: bool,
        room_size: f64,
        damping: f64,
        width: f64,
        level: f64,
    ) {
        let _reverb_guard = self.reverb_switch_lock.lock_safe();
        {
            // Under the lock that the tick reads the signal path with.
            let mut inner = self.inner.lock_safe();
            inner.effects.reverb_enabled = enabled;
            self.reverb_target.store(enabled, Ordering::Release);
        }
        let Some(freeverb) = &self.graph.freeverb else {
            return;
        };
        let level = if enabled { level } else { 0.0 };
        for (property, value, fallback) in [
            ("level", level, 0.0),
            ("room-size", room_size, 0.5),
            ("damping", damping, 0.2),
            ("width", width, 1.0),
        ] {
            freeverb.set_property(property, clamp_finite(value, 0.0..=1.0, fallback) as f32);
        }
        if self.is_reverb_linked() != enabled || self.reverb_probe_pending.load(Ordering::Acquire) {
            self.relink_reverb(freeverb, enabled);
        }
    }

    /// Returns whether `freeverb` is currently linked between `queue_sink` and `equalizer_10bands`.
    pub fn is_reverb_linked(&self) -> bool {
        let Graph {
            queue_sink,
            freeverb,
            ..
        } = &*self.graph;
        freeverb
            .as_ref()
            .is_some_and(|freeverb| is_linked_after(queue_sink, freeverb))
    }

    /// Parks `freeverb` when it is neither wanted nor linked. It must be parked whenever the
    /// pipeline stops, or restarting the pipeline would start the orphaned element too.
    pub(super) fn park_unused_reverb(&self) {
        if let Some(freeverb) = &self.graph.freeverb
            && !self.reverb_target.load(Ordering::Acquire)
            && !self.is_reverb_linked()
        {
            Self::park_reverb(freeverb);
        }
    }

    /// Locks an unlinked `freeverb` in `Null`.
    pub(super) fn park_reverb(freeverb: &gst::Element) {
        freeverb.set_locked_state(true);
        let _ = freeverb.set_state(gst::State::Null);
    }

    /// Parks an unlinked `freeverb` after a deferred `IDLE` probe unlinked it off-thread.
    pub(super) fn park_pending_reverb(&self) {
        if self.reverb_park_pending.swap(false, Ordering::AcqRel) {
            let _reverb_guard = self.reverb_switch_lock.lock_safe();
            self.park_unused_reverb();
        }
    }

    fn relink_reverb(&self, freeverb: &gst::Element, enable: bool) {
        // Ensure `freeverb` matches the pipeline state before linking it in.
        if enable {
            self.reverb_park_pending.store(false, Ordering::Release);
            freeverb.set_locked_state(false);
            let _ = freeverb.sync_state_with_parent();
        }

        // If a deferred probe from a paused state is already armed, updating `reverb_target`
        // (done above) is sufficient; avoid stacking redundant `IDLE` probes.
        if self.reverb_probe_pending.swap(true, Ordering::AcqRel) {
            if !enable {
                self.reverb_park_pending.store(true, Ordering::Release);
            }
            return;
        }

        let Some(upstream_src) = self.graph.queue_sink.static_pad("src") else {
            self.reverb_probe_pending.store(false, Ordering::Release);
            return;
        };

        let target = Arc::clone(&self.reverb_target);
        let pending = Arc::clone(&self.reverb_probe_pending);
        let park_pending = Arc::clone(&self.reverb_park_pending);
        let done = Arc::new((Mutex::new(false), std::sync::Condvar::new()));
        let done_probe = Arc::clone(&done);
        let fv_probe = freeverb.clone();
        let upstream_probe = self.graph.queue_sink.clone();
        let eq_probe = self.graph.equalizer.clone();

        upstream_src.add_probe(gst::PadProbeType::IDLE, move |_pad, _info| {
            let want = target.load(Ordering::Acquire);
            let linked = is_linked_after(&upstream_probe, &fv_probe);
            if want && !linked {
                upstream_probe.unlink(&eq_probe);
                if upstream_probe.link(&fv_probe).is_err() || fv_probe.link(&eq_probe).is_err() {
                    warn!("Failed to link freeverb dynamically; falling back to direct queue->EQ");
                    upstream_probe.unlink(&fv_probe);
                    fv_probe.unlink(&eq_probe);
                    let _ = upstream_probe.link(&eq_probe);
                }
            }
            if !want {
                if linked {
                    upstream_probe.unlink(&fv_probe);
                    fv_probe.unlink(&eq_probe);
                    if upstream_probe.link(&eq_probe).is_err() {
                        warn!(
                            "Failed to relink the output queue to the equalizer without freeverb"
                        );
                    }
                }
                park_pending.store(true, Ordering::Release);
            }
            pending.store(false, Ordering::Release);
            let (mtx, cv) = &*done_probe;
            *mtx.lock_safe() = true;
            cv.notify_all();
            gst::PadProbeReturn::Remove
        });

        let wait_limit = if self.graph.pipeline.current_state() == gst::State::Paused {
            RELINK_WAIT_PAUSED
        } else {
            RELINK_WAIT
        };
        let (mtx, cv) = &*done;
        let finished = cv
            .wait_timeout_while(mtx.lock_safe(), wait_limit, |done| !*done)
            .is_ok_and(|(done, _)| *done);

        // Transition `freeverb` back to `Null` outside the streaming thread once unlinked.
        if finished && !enable && !self.is_reverb_linked() {
            self.reverb_park_pending.store(false, Ordering::Release);
            Self::park_reverb(freeverb);
        }
    }
}

fn is_linked_after(upstream: &gst::Element, freeverb: &gst::Element) -> bool {
    upstream
        .static_pad("src")
        .and_then(|pad| pad.peer())
        .and_then(|peer| peer.parent_element())
        .is_some_and(|parent| parent == *freeverb)
}
