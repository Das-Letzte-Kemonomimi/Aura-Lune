//! Volume, smooth (equal-power) transitions and crossfade.

use super::volume_fader::FadeTarget;
use super::*;

/// A fade cut into short steps.
#[derive(Debug, Clone, Copy)]
pub(super) struct Ramp {
    steps: u64,
    pub(super) step: Duration,
}

/// Hides the click of a pause, a resume or a seek (32 ms).
pub(super) const MICRO_FADE: Ramp = Ramp {
    steps: 4,
    step: Duration::from_millis(8),
};
/// Brings the sound back after a seek (48 ms).
pub(super) const SEEK_RETURN: Ramp = Ramp {
    steps: 6,
    step: Duration::from_millis(8),
};

impl Ramp {
    /// Steps of about `step_ms`, as many as `count` allows.
    pub(super) fn new(
        length: Duration,
        step_ms: u64,
        count: std::ops::RangeInclusive<u64>,
    ) -> Self {
        let total_ms = length.as_millis() as u64;
        let steps = (total_ms / step_ms).clamp(*count.start(), *count.end());
        Self {
            steps,
            step: Duration::from_millis((total_ms / steps).max(1)),
        }
    }

    /// The progress after each step; the last one is 1.
    pub(super) fn progress(self) -> impl Iterator<Item = f64> {
        (1..=self.steps).map(move |i| i as f64 / self.steps as f64)
    }

    /// Calls `apply` with the progress of each step and sleeps in between. Ends early, and
    /// returns `false`, when `apply` does.
    pub(super) fn run(self, mut apply: impl FnMut(f64) -> bool) -> bool {
        for progress in self.progress() {
            if !apply(progress) {
                return false;
            }
            std::thread::sleep(self.step);
        }
        true
    }
}

/// Tells a running fade whether it still may touch the volume: a newer fade or another source
/// ends it.
pub(super) struct FadeToken {
    fade_generation: Arc<AtomicU64>,
    source_gen: Arc<AtomicU64>,
    started: (u64, u64),
}

impl FadeToken {
    pub(super) fn is_current(&self) -> bool {
        let now = (
            self.fade_generation.load(Ordering::SeqCst),
            self.source_gen.load(Ordering::SeqCst),
        );
        now == self.started
    }
}

/// Marks an equal-power fade-in as running, until it is dropped.
struct FadeInGuard {
    fading_in_gen: Arc<AtomicU64>,
    expected_gen: u64,
}

impl FadeInGuard {
    fn claim(fading_in_gen: &Arc<AtomicU64>, fade_gen: u64) -> Self {
        fading_in_gen.store(fade_gen, Ordering::SeqCst);
        Self {
            fading_in_gen: Arc::clone(fading_in_gen),
            expected_gen: fade_gen,
        }
    }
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

    /// A token for the fade of generation `fade_gen` over the source loaded now.
    pub(super) fn fade_token(&self, fade_gen: u64) -> FadeToken {
        FadeToken {
            fade_generation: Arc::clone(&self.fade_generation),
            source_gen: Arc::clone(&self.source_gen),
            started: (fade_gen, self.source_gen.load(Ordering::SeqCst)),
        }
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
            let generation = self.bump_fade_generation();
            self.atomic_volume
                .store(clamped.to_bits(), Ordering::Relaxed);
            return (&self.volume_element, clamped, generation);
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
        let generation = self.ramp_generation.fetch_add(1, Ordering::SeqCst) + 1;
        if let Some(fader) = &self.volume_fader {
            fader.set_target(None);
        }
        generation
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
        let finished = Ramp::new(duration, 8, 4..=50).run(|t| {
            if fade_gen.load(Ordering::Relaxed) != current_gen {
                return false;
            }
            // Equal-power cosine curve: from 1.0 (start) to 0.0 (end)
            let gain = (t * std::f64::consts::FRAC_PI_2).cos();
            volume.set_property("volume", start_vol * gain);
            true
        });
        if finished && fade_gen.load(Ordering::Relaxed) == current_gen {
            volume.set_property("volume", 0.0f64);
        }
    }

    /// Resumes playback with an equal-power fade-in of the given duration.
    pub fn play_with_fade_duration(&self, duration: Duration) -> Result<(), AudioEngineError> {
        let current_gen = self.bump_fade_generation();
        let fading_in = FadeInGuard::claim(&self.fading_in_gen, current_gen);
        let Some(prep) = self.prepare_for_playback(true)? else {
            debug!("No file loaded and no active track in the queue; skipping play_with_fade");
            return Ok(());
        };
        let token = self.fade_token(current_gen);

        // Change the pipeline state outside the `inner` mutex
        prep.pipeline.set_state(gst::State::Playing)?;

        if prep.deferred_seek {
            return Ok(());
        }

        if prep.target_vol <= 0.001 || duration.is_zero() {
            if self.fade_generation.load(Ordering::SeqCst) == current_gen {
                prep.volume.set_property("volume", self.fade_level());
            }
            return Ok(());
        }

        std::thread::spawn(move || {
            let _fading_in = fading_in;
            // Wait for the pipeline preroll (up to 150 ms) in the background, so audio buffers reach
            // the output before the fade-in curve starts, without blocking the calling (IPC/UI) thread
            let _ = prep.pipeline.state(gst::ClockTime::from_mseconds(150));
            let finished = Ramp::new(duration, 10, 6..=100).run(|t| {
                if !token.is_current() {
                    return false;
                }
                // Equal-power sine curve: from 0.0 (start) to 1.0 (end)
                let gain = (t * std::f64::consts::FRAC_PI_2).sin();
                prep.volume.set_property("volume", prep.target_vol * gain);
                true
            });
            if finished && token.is_current() {
                prep.volume.set_property("volume", prep.target_vol);
            }
        });

        Ok(())
    }

    /// Sets the crossfade duration in milliseconds (0 - 8000 ms).
    pub fn set_crossfade_duration_ms(&self, duration_ms: u64) {
        let mut inner = self.inner.lock_safe();
        inner.transport.crossfade_duration_ms = duration_ms.clamp(0, 8000);
    }

    /// Returns the current crossfade duration in milliseconds.
    pub fn crossfade_duration_ms(&self) -> u64 {
        let inner = self.inner.lock_safe();
        inner.transport.crossfade_duration_ms
    }
}

#[cfg(test)]
#[path = "fades_test.rs"]
mod tests;
