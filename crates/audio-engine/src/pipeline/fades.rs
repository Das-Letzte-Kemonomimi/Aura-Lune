//! Volume, smooth (equal-power) transitions and crossfade.

use super::*;
use std::sync::Condvar;

#[derive(Debug, Clone, Copy)]
struct FadeTarget {
    start_vol: f64,
    target_vol: f64,
    duration: Duration,
    gen_id: u64,
}

#[derive(Default)]
struct FaderState {
    target: Option<FadeTarget>,
    stop: bool,
}

struct VolumeFaderInner {
    state: Mutex<FaderState>,
    cvar: Condvar,
    thread: Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl Drop for VolumeFaderInner {
    fn drop(&mut self) {
        {
            let mut guard = self
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            guard.stop = true;
            guard.target = None;
            self.cvar.notify_all();
        }
        if let Some(handle) = self
            .thread
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
        {
            let _ = handle.join();
        }
    }
}

/// Persistent single-thread volume fader owned by [`AudioEngine`].
#[derive(Clone)]
pub(super) struct VolumeFader(Arc<VolumeFaderInner>);

impl VolumeFader {
    pub(super) fn spawn(volume_el: gst::Element, fade_gen: Arc<AtomicU64>) -> Self {
        let inner = Arc::new(VolumeFaderInner {
            state: Mutex::new(FaderState::default()),
            cvar: Condvar::new(),
            thread: Mutex::new(None),
        });
        let worker_inner = Arc::clone(&inner);
        let handle = std::thread::Builder::new()
            .name("aura-volume-fader".into())
            .spawn(move || Self::worker_loop(&worker_inner, &volume_el, &fade_gen));

        match handle {
            Ok(h) => {
                *inner
                    .thread
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(h);
            }
            Err(e) => {
                warn!("Failed to start persistent volume fader thread: {}", e);
            }
        }
        Self(inner)
    }

    fn set_target(&self, target: Option<FadeTarget>) {
        let mut guard = self
            .0
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.target = target;
        self.0.cvar.notify_one();
    }

    fn worker_loop(inner: &VolumeFaderInner, volume_el: &gst::Element, fade_gen: &Arc<AtomicU64>) {
        loop {
            let target = {
                let mut guard = inner
                    .state
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                while !guard.stop && guard.target.is_none() {
                    guard = inner
                        .cvar
                        .wait(guard)
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                }
                if guard.stop {
                    return;
                }
                guard.target.take()
            };

            let Some(target) = target else {
                continue;
            };

            // 10 ms floor: the UI's "instant" mode asks for 15 ms, a click-free ramp that still feels immediate.
            let total_ms = target.duration.as_millis().clamp(10, 500) as u64;
            let step_ms = 8u64;
            let steps = (total_ms / step_ms).clamp(4, 40) as usize;
            let step_time = Duration::from_millis((total_ms / steps as u64).max(1));

            for i in 1..=steps {
                if fade_gen.load(Ordering::Relaxed) != target.gen_id {
                    break;
                }
                let t = (i as f64) / (steps as f64);
                // Smooth (cosine) S-curve: gentle acceleration and deceleration without jumps
                let factor = (1.0 - (t * std::f64::consts::PI).cos()) * 0.5;
                let interpolated =
                    target.start_vol + (target.target_vol - target.start_vol) * factor;
                volume_el.set_property("volume", interpolated);

                let guard = inner
                    .state
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                if guard.stop {
                    return;
                }
                if guard.target.is_some() || fade_gen.load(Ordering::Relaxed) != target.gen_id {
                    break;
                }
                let (after, _) = inner
                    .cvar
                    .wait_timeout_while(guard, step_time, |s| !s.stop && s.target.is_none())
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                if after.stop {
                    return;
                }
                if after.target.is_some() {
                    break;
                }
            }

            if fade_gen.load(Ordering::Relaxed) == target.gen_id {
                volume_el.set_property("volume", target.target_vol);
            }
        }
    }
}

struct FadeInGuard {
    fading_in_gen: Arc<AtomicU64>,
    expected_gen: u64,
}

impl Drop for FadeInGuard {
    fn drop(&mut self) {
        let _ = self.fading_in_gen.compare_exchange(
            self.expected_gen,
            0,
            Ordering::SeqCst,
            Ordering::SeqCst,
        );
    }
}

impl AudioEngine {
    /// Claims a new fade generation and cancels any active equal-power fade-in / S-curve volume ramp.
    pub(super) fn bump_fade_generation(&self) -> u64 {
        let next = self.fade_generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.fading_in_gen.store(0, Ordering::SeqCst);
        if self.stream_volume.is_some() {
            // The user's ramp runs on the sink and must reach its target through any fade.
            return next;
        }
        if let Some(fader) = &self.volume_fader {
            fader.set_target(None);
        }
        next
    }

    /// Whether an equal-power fade-in is currently active for the latest fade generation.
    pub(super) fn is_fading_in(&self) -> bool {
        let active = self.fading_in_gen.load(Ordering::SeqCst);
        active != 0 && active == self.fade_generation.load(Ordering::SeqCst)
    }

    /// The volume element's level while no fade is running. When the sink applies the user's
    /// volume, only the boost above 100 % is left for the element.
    pub(super) fn fade_level(&self) -> f64 {
        let user = self.volume();
        if self.stream_volume.is_some() {
            return user.max(1.0);
        }
        user
    }

    /// Stores the user's volume and claims a generation for its ramp. Returns the element that
    /// applies it, the level to reach there, and the generation.
    fn begin_volume_change(&self, clamped: f64) -> (&gst::Element, f64, u64) {
        let Some(stream) = &self.stream_volume else {
            let gen = self.bump_fade_generation();
            self.atomic_volume
                .store(clamped.to_bits(), Ordering::Relaxed);
            return (&self.volume_element, clamped, gen);
        };
        let old_level = self.fade_level();
        self.atomic_volume
            .store(clamped.to_bits(), Ordering::Relaxed);
        let level = self.fade_level();
        if level != old_level {
            self.bump_fade_generation();
            self.volume_element.set_property("volume", level);
        }
        (stream, clamped.min(1.0), self.cancel_stream_ramp())
    }

    /// Stops a running ramp on the sink and returns the generation for the next one.
    fn cancel_stream_ramp(&self) -> u64 {
        let gen = self.ramp_generation.fetch_add(1, Ordering::SeqCst) + 1;
        if let Some(fader) = &self.volume_fader {
            fader.set_target(None);
        }
        gen
    }

    /// Gives a sink that applies the user's volume its level back.
    pub(super) fn restore_stream_volume(&self) {
        let Some(stream) = &self.stream_volume else {
            return;
        };
        self.cancel_stream_ramp();
        stream.set_property("volume", self.volume().min(1.0));
    }

    /// Sets the volume (range 0.0 to 1.0+) immediately, without blocking on the main pipeline mutex.
    pub fn set_volume(&self, volume: f64) -> Result<(), AudioEngineError> {
        if !volume.is_finite() {
            return Err(AudioEngineError::Validation(
                "Volume must be a finite number".into(),
            ));
        }
        let clamped = volume.clamp(0.0, 2.0);
        let (element, target, _) = self.begin_volume_change(clamped);
        element.set_property("volume", target);
        debug!("Volume set to: {:.2}", clamped);
        Ok(())
    }

    /// Sets the volume with smooth interpolation (S-curve ramp), avoiding digital clicks.
    pub fn set_volume_smooth(
        &self,
        volume: f64,
        duration: Duration,
    ) -> Result<(), AudioEngineError> {
        if !volume.is_finite() {
            return Err(AudioEngineError::Validation(
                "Volume must be a finite number".into(),
            ));
        }
        let clamped = volume.clamp(0.0, 2.0);
        let (element, target_vol, gen_id) = self.begin_volume_change(clamped);
        let start_vol = element.property::<f64>("volume");

        if duration.is_zero() || (start_vol - target_vol).abs() < 0.005 {
            element.set_property("volume", target_vol);
            debug!("Volume set immediately to: {:.2}", clamped);
            return Ok(());
        }

        if let Some(fader) = &self.volume_fader {
            fader.set_target(Some(FadeTarget {
                start_vol,
                target_vol,
                duration,
                gen_id,
            }));
        } else {
            element.set_property("volume", target_vol);
        }

        debug!(
            "Started a smooth volume transition to: {:.2} ({} ms)",
            clamped,
            duration.as_millis()
        );
        Ok(())
    }

    /// Returns the current user-set volume (a lock-free atomic).
    pub fn volume(&self) -> f64 {
        f64::from_bits(self.atomic_volume.load(Ordering::Relaxed))
    }

    /// Whether the sink applies the user's volume, after its own buffer.
    pub fn sink_applies_volume(&self) -> bool {
        self.stream_volume.is_some()
    }

    /// Returns the volume applied to the output right now. It differs from [`Self::volume`]
    /// while a fade is running, and is `0.0` when a fade-out has finished.
    pub fn applied_volume(&self) -> f64 {
        let level = self.volume_element.property::<f64>("volume");
        match &self.stream_volume {
            Some(stream) => level * stream.property::<f64>("volume"),
            None => level,
        }
    }

    /// Fades the volume out on an equal-power (cosine) curve.
    pub(super) fn fade_out_equal_power(
        volume: &gst::Element,
        start_vol: f64,
        duration: Duration,
        fade_gen: &Arc<AtomicU64>,
        current_gen: u64,
    ) {
        if start_vol <= 0.001 || duration.is_zero() {
            volume.set_property("volume", 0.0f64);
            return;
        }
        let total_ms = duration.as_millis() as u64;
        let step_ms = 8u64;
        let steps = (total_ms / step_ms).clamp(4, 50) as usize;
        let step_time = Duration::from_millis((total_ms / steps as u64).max(1));

        for i in 1..=steps {
            if fade_gen.load(Ordering::Relaxed) != current_gen {
                return;
            }
            let t = (i as f64) / (steps as f64);
            // Equal-power cosine curve: from 1.0 (start) to 0.0 (end)
            let gain = (t * std::f64::consts::FRAC_PI_2).cos();
            volume.set_property("volume", start_vol * gain);
            std::thread::sleep(step_time);
        }
        if fade_gen.load(Ordering::Relaxed) == current_gen {
            volume.set_property("volume", 0.0f64);
        }
    }

    /// Fades the volume in on an equal-power (sine) curve.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn fade_in_equal_power(
        volume: gst::Element,
        target_vol: f64,
        duration: Duration,
        fade_gen: Arc<AtomicU64>,
        fading_in_gen: Arc<AtomicU64>,
        source_gen: Arc<AtomicU64>,
        current_gen: u64,
        start_source_gen: u64,
    ) {
        let _guard = FadeInGuard {
            fading_in_gen: Arc::clone(&fading_in_gen),
            expected_gen: current_gen,
        };
        if fade_gen.load(Ordering::SeqCst) != current_gen
            || source_gen.load(Ordering::SeqCst) != start_source_gen
        {
            return;
        }
        fading_in_gen.store(current_gen, Ordering::SeqCst);
        if target_vol <= 0.001 || duration.is_zero() {
            volume.set_property("volume", target_vol);
            return;
        }
        let total_ms = duration.as_millis() as u64;
        let step_ms = 10u64;
        let steps = (total_ms / step_ms).clamp(6, 100) as usize;
        let step_time = Duration::from_millis((total_ms / steps as u64).max(1));

        for i in 1..=steps {
            if fade_gen.load(Ordering::SeqCst) != current_gen
                || source_gen.load(Ordering::SeqCst) != start_source_gen
            {
                return;
            }
            let t = (i as f64) / (steps as f64);
            // Equal-power sine curve: from 0.0 (start) to 1.0 (end)
            let gain = (t * std::f64::consts::FRAC_PI_2).sin();
            volume.set_property("volume", target_vol * gain);
            std::thread::sleep(step_time);
        }
        if fade_gen.load(Ordering::SeqCst) == current_gen
            && source_gen.load(Ordering::SeqCst) == start_source_gen
        {
            volume.set_property("volume", target_vol);
        }
    }

    /// Resumes playback with an equal-power fade-in of the given duration.
    pub fn play_with_fade_duration(&self, duration: Duration) -> Result<(), AudioEngineError> {
        let current_gen = self.bump_fade_generation();
        self.fading_in_gen.store(current_gen, Ordering::SeqCst);
        let Some(prep) = self.prepare_for_playback(true)? else {
            let _ = self.fading_in_gen.compare_exchange(
                current_gen,
                0,
                Ordering::SeqCst,
                Ordering::SeqCst,
            );
            debug!("No file loaded and no active track in the queue; skipping play_with_fade");
            return Ok(());
        };
        let start_source_gen = self.source_gen.load(Ordering::SeqCst);

        // Change the pipeline state outside the `inner` mutex
        prep.pipeline.set_state(gst::State::Playing)?;

        if prep.deferred_seek {
            let _ = self.fading_in_gen.compare_exchange(
                current_gen,
                0,
                Ordering::SeqCst,
                Ordering::SeqCst,
            );
            return Ok(());
        }

        if prep.target_vol <= 0.001 || duration.is_zero() {
            let _ = self.fading_in_gen.compare_exchange(
                current_gen,
                0,
                Ordering::SeqCst,
                Ordering::SeqCst,
            );
            if self.fade_generation.load(Ordering::SeqCst) == current_gen {
                prep.volume.set_property("volume", self.volume());
            }
            return Ok(());
        }

        let fade_gen = Arc::clone(&self.fade_generation);
        let fading_in_gen = Arc::clone(&self.fading_in_gen);
        let source_gen = Arc::clone(&self.source_gen);
        let pipeline_wait = prep.pipeline.clone();
        std::thread::spawn(move || {
            let _guard = FadeInGuard {
                fading_in_gen: Arc::clone(&fading_in_gen),
                expected_gen: current_gen,
            };
            // Wait for the pipeline preroll (up to 150 ms) in the background, so audio buffers reach
            // the output before the fade-in curve starts, without blocking the calling (IPC/UI) thread
            let _ = pipeline_wait.state(gst::ClockTime::from_mseconds(150));
            if fade_gen.load(Ordering::SeqCst) != current_gen
                || source_gen.load(Ordering::SeqCst) != start_source_gen
            {
                return;
            }
            Self::fade_in_equal_power(
                prep.volume,
                prep.target_vol,
                duration,
                fade_gen,
                fading_in_gen,
                source_gen,
                current_gen,
                start_source_gen,
            );
        });

        Ok(())
    }

    /// Sets the crossfade duration in milliseconds (0 - 8000 ms).
    pub fn set_crossfade_duration_ms(&self, duration_ms: u64) {
        let mut inner = self.inner.lock_safe();
        inner.crossfade_duration_ms = duration_ms.clamp(0, 8000);
    }

    /// Returns the current crossfade duration in milliseconds.
    pub fn crossfade_duration_ms(&self) -> u64 {
        let inner = self.inner.lock_safe();
        inner.crossfade_duration_ms
    }
}
