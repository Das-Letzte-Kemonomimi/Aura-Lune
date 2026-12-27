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

        let clamp01 = |v: f64, fallback: f64| {
            if v.is_finite() {
                v.clamp(0.0, 1.0)
            } else {
                fallback
            }
        };

        let relink_targets = {
            let mut inner = self.inner.lock_safe();
            inner.effects.reverb_enabled = enabled;
            inner.effects.reverb_room_size = clamp01(room_size, 0.5);
            inner.effects.reverb_damping = clamp01(damping, 0.2);
            inner.effects.reverb_width = clamp01(width, 1.0);
            inner.effects.reverb_level = clamp01(level, 0.0);
            self.reverb_target.store(enabled, Ordering::Release);

            if let Some(ref fv) = inner.freeverb {
                let actual_level = if enabled {
                    inner.effects.reverb_level as f32
                } else {
                    0.0f32
                };
                fv.set_property("level", actual_level);
                fv.set_property("room-size", inner.effects.reverb_room_size as f32);
                fv.set_property("damping", inner.effects.reverb_damping as f32);
                fv.set_property("width", inner.effects.reverb_width as f32);

                let linked = Self::is_fv_linked(inner.reverb_upstream(), fv);
                if linked != enabled || self.reverb_probe_pending.load(Ordering::Acquire) {
                    Some((
                        inner.pipeline.clone(),
                        inner.reverb_upstream().clone(),
                        fv.clone(),
                        inner.equalizer.clone(),
                    ))
                } else {
                    None
                }
            } else {
                None
            }
        };

        if let Some((pipeline, upstream, fv, equalizer)) = relink_targets {
            self.relink_reverb(pipeline, upstream, fv, equalizer, enabled);
        }
    }

    pub(super) fn is_fv_linked(upstream: &gst::Element, fv: &gst::Element) -> bool {
        upstream
            .static_pad("src")
            .and_then(|pad| pad.peer())
            .and_then(|peer| peer.parent_element())
            .is_some_and(|parent| parent == *fv)
    }

    /// `freeverb` when it is neither wanted nor linked. It must be parked whenever the
    /// pipeline stops, or restarting the pipeline would start the orphaned element too.
    pub(super) fn unused_reverb(&self, inner: &PipelineInner) -> Option<gst::Element> {
        if self.reverb_target.load(Ordering::Acquire) {
            return None;
        }
        inner
            .freeverb
            .as_ref()
            .filter(|fv| !Self::is_fv_linked(inner.reverb_upstream(), fv))
            .cloned()
    }

    /// Locks an unlinked `freeverb` in `Null`.
    pub(super) fn park_reverb(freeverb: Option<gst::Element>) {
        if let Some(fv) = freeverb {
            fv.set_locked_state(true);
            let _ = fv.set_state(gst::State::Null);
        }
    }

    /// Parks an unlinked `freeverb` after a deferred `IDLE` probe unlinked it off-thread.
    pub(super) fn park_pending_reverb(&self) {
        if !self.reverb_park_pending.swap(false, Ordering::AcqRel) {
            return;
        }
        let _reverb_guard = self.reverb_switch_lock.lock_safe();
        let unused = {
            let inner = self.inner.lock_safe();
            self.unused_reverb(&inner)
        };
        Self::park_reverb(unused);
    }

    fn relink_reverb(
        &self,
        pipeline: gst::Pipeline,
        upstream: gst::Element,
        fv: gst::Element,
        equalizer: gst::Element,
        enable: bool,
    ) {
        // Ensure `freeverb` matches the pipeline state before linking it in.
        if enable {
            self.reverb_park_pending.store(false, Ordering::Release);
            fv.set_locked_state(false);
            let _ = fv.sync_state_with_parent();
        }

        // If a deferred probe from a paused state is already armed, updating `reverb_target`
        // (done above) is sufficient; avoid stacking redundant `IDLE` probes.
        if self.reverb_probe_pending.swap(true, Ordering::AcqRel) {
            if !enable {
                self.reverb_park_pending.store(true, Ordering::Release);
            }
            return;
        }

        let Some(upstream_src) = upstream.static_pad("src") else {
            self.reverb_probe_pending.store(false, Ordering::Release);
            return;
        };

        let target = Arc::clone(&self.reverb_target);
        let pending = Arc::clone(&self.reverb_probe_pending);
        let park_pending = Arc::clone(&self.reverb_park_pending);
        let done = Arc::new((Mutex::new(false), std::sync::Condvar::new()));
        let done_probe = Arc::clone(&done);
        let fv_probe = fv.clone();
        let upstream_probe = upstream.clone();
        let eq_probe = equalizer.clone();

        upstream_src.add_probe(gst::PadProbeType::IDLE, move |_pad, _info| {
            let want = target.load(Ordering::Acquire);
            let linked = AudioEngine::is_fv_linked(&upstream_probe, &fv_probe);
            if want && !linked {
                upstream_probe.unlink(&eq_probe);
                if upstream_probe.link(&fv_probe).is_err() || fv_probe.link(&eq_probe).is_err() {
                    warn!("Failed to link freeverb dynamically; falling back to direct queue->EQ");
                    upstream_probe.unlink(&fv_probe);
                    fv_probe.unlink(&eq_probe);
                    let _ = upstream_probe.link(&eq_probe);
                }
            } else if !want && linked {
                upstream_probe.unlink(&fv_probe);
                fv_probe.unlink(&eq_probe);
                if upstream_probe.link(&eq_probe).is_err() {
                    warn!("Failed to relink the output queue directly to equalizer after unlinking freeverb");
                }
                park_pending.store(true, Ordering::Release);
            } else if !want {
                park_pending.store(true, Ordering::Release);
            }
            pending.store(false, Ordering::Release);
            let (mtx, cv) = &*done_probe;
            if let Ok(mut guard) = mtx.lock() {
                *guard = true;
                cv.notify_all();
            }
            gst::PadProbeReturn::Remove
        });

        let wait_limit = if pipeline.current_state() == gst::State::Paused {
            RELINK_WAIT_PAUSED
        } else {
            RELINK_WAIT
        };
        let (mtx, cv) = &*done;
        let finished = mtx
            .lock()
            .ok()
            .and_then(|guard| cv.wait_timeout_while(guard, wait_limit, |done| !*done).ok())
            .is_some_and(|(guard, _)| *guard);

        // Transition `freeverb` back to `Null` outside the streaming thread once unlinked.
        if finished && !enable && !Self::is_fv_linked(&upstream, &fv) {
            self.reverb_park_pending.store(false, Ordering::Release);
            fv.set_locked_state(true);
            let _ = fv.set_state(gst::State::Null);
        }
    }

    /// Returns whether `freeverb` is currently linked between `queue_sink` and `equalizer_10bands`.
    pub fn is_reverb_linked(&self) -> bool {
        let inner = self.inner.lock_safe();
        inner
            .freeverb
            .as_ref()
            .is_some_and(|fv| Self::is_fv_linked(inner.reverb_upstream(), fv))
    }

    /// Returns the current reverb parameters (enabled, room_size, damping, width, level).
    pub fn reverb_params(&self) -> (bool, f64, f64, f64, f64) {
        let inner = self.inner.lock_safe();
        (
            inner.effects.reverb_enabled,
            inner.effects.reverb_room_size,
            inner.effects.reverb_damping,
            inner.effects.reverb_width,
            inner.effects.reverb_level,
        )
    }
}
