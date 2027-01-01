//! Volume, smooth (equal-power) transitions and crossfade.

use super::volume_fader::FadeTarget;
use super::*;
use std::f64::consts::FRAC_PI_2;

/// A volume too low to hear: there is nothing to fade.
pub(super) const SILENT_LEVEL: f64 = 0.001;

/// The gain of an equal-power fade-in at `progress` (0 to 1).
pub(super) fn equal_power_in(progress: f64) -> f64 {
    (progress * FRAC_PI_2).sin()
}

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

/// The generation of a fade-in or load that is under way, kept in a shared slot until it is over
/// or a newer one has taken the slot.
pub(super) struct RunningGeneration {
    slot: Arc<AtomicU64>,
    generation: u64,
}

impl RunningGeneration {
    pub(super) fn claim(slot: &Arc<AtomicU64>, generation: u64) -> Self {
        slot.store(generation, Ordering::SeqCst);
        Self {
            slot: Arc::clone(slot),
            generation,
        }
    }
}

impl Drop for RunningGeneration {
    fn drop(&mut self) {
        let _ = self
            .slot
            .compare_exchange(self.generation, 0, Ordering::SeqCst, Ordering::SeqCst);
    }
}

impl AudioEngine {
    /// Claims a new fade generation and cancels any active equal-power fade-in / S-curve volume ramp.
    pub(super) fn bump_fade_generation(&self) -> u64 {
        let next = self.fade_generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.fading_in_gen.store(0, Ordering::SeqCst);
        // A sink that applies the user's volume has a ramp of its own, which must reach its target
        // through any fade.
        if self.graph.stream_volume.is_none() {
            self.volume_fader.set_target(None);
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

    /// Moves the volume element, which applies the fades.
    pub(super) fn set_fade_level(&self, level: f64) {
        self.graph.volume.set_property("volume", level);
    }

    /// The volume element's level while no fade is running. When the sink applies the user's
    /// volume, only the boost above 100 % is left for the element.
    pub(super) fn fade_level(&self) -> f64 {
        let user = self.volume();
        if self.graph.stream_volume.is_some() {
            return user.max(1.0);
        }
        user
    }

    /// Stores the user's volume and claims a generation for its ramp. Returns the element that
    /// applies it, the level to reach there, and the generation.
    fn begin_volume_change(&self, clamped: f64) -> (&gst::Element, f64, u64) {
        let Some(stream) = &self.graph.stream_volume else {
            let generation = self.bump_fade_generation();
            self.atomic_volume
                .store(clamped.to_bits(), Ordering::Relaxed);
            return (&self.graph.volume, clamped, generation);
        };
        let old_level = self.fade_level();
        self.atomic_volume
            .store(clamped.to_bits(), Ordering::Relaxed);
        let level = self.fade_level();
        if level != old_level {
            self.bump_fade_generation();
            self.set_fade_level(level);
        }
        (stream, clamped.min(1.0), self.cancel_stream_ramp())
    }

    /// Stops a running ramp on the sink and returns the generation for the next one.
    fn cancel_stream_ramp(&self) -> u64 {
        let generation = self.ramp_generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.volume_fader.set_target(None);
        generation
    }

    /// Gives a sink that applies the user's volume its level back.
    pub(super) fn restore_stream_volume(&self) {
        if let Some(stream) = &self.graph.stream_volume {
            self.cancel_stream_ramp();
            stream.set_property("volume", self.volume().min(1.0));
        }
    }

    /// Sets the volume (range 0.0 to 1.0+) immediately, without blocking on the main pipeline mutex.
    pub fn set_volume(&self, volume: f64) -> Result<(), AudioEngineError> {
        self.set_volume_smooth(volume, Duration::ZERO)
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
        } else {
            self.volume_fader.set_target(Some(FadeTarget {
                start_vol,
                target_vol,
                duration,
                gen_id,
            }));
        }
        debug!(
            "Volume set to {clamped:.2} over {} ms",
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
        self.graph.stream_volume.is_some()
    }

    /// Returns the volume applied to the output right now. It differs from [`Self::volume`]
    /// while a fade is running, and is `0.0` when a fade-out has finished.
    pub fn applied_volume(&self) -> f64 {
        let level = self.graph.volume.property::<f64>("volume");
        match &self.graph.stream_volume {
            Some(stream) => level * stream.property::<f64>("volume"),
            None => level,
        }
    }

    /// Fades the volume out on an equal-power (cosine) curve, cancelling earlier fades.
    pub(super) fn fade_out(&self, duration: Duration) {
        let generation = self.bump_fade_generation();
        let is_current = || self.fade_generation.load(Ordering::Relaxed) == generation;
        let start_level = self.fade_level();
        if start_level > SILENT_LEVEL && !duration.is_zero() {
            Ramp::new(duration, 8, 4..=50).run(|t| {
                if is_current() {
                    self.set_fade_level(start_level * (t * FRAC_PI_2).cos());
                }
                is_current()
            });
        }
        if is_current() {
            self.set_fade_level(0.0);
        }
    }

    /// Resumes playback with an equal-power fade-in of the given duration.
    pub fn play_with_fade_duration(&self, duration: Duration) -> Result<(), AudioEngineError> {
        let fade_gen = self.bump_fade_generation();
        let fading_in = RunningGeneration::claim(&self.fading_in_gen, fade_gen);
        let Some(token) = self.start_pipeline(fade_gen, true)? else {
            return Ok(());
        };
        let target_level = self.fade_level();
        if target_level <= SILENT_LEVEL || duration.is_zero() {
            if token.is_current() {
                self.set_fade_level(target_level);
            }
            return Ok(());
        }

        let graph = Arc::clone(&self.graph);
        std::thread::spawn(move || {
            let _fading_in = fading_in;
            // Wait for the pipeline preroll (up to 150 ms) in the background, so audio buffers reach
            // the output before the fade-in curve starts, without blocking the calling (IPC/UI) thread
            let _ = graph.pipeline.state(gst::ClockTime::from_mseconds(150));
            Ramp::new(duration, 10, 6..=100).run(|t| {
                if token.is_current() {
                    let level = target_level * equal_power_in(t);
                    graph.volume.set_property("volume", level);
                }
                token.is_current()
            });
            if token.is_current() {
                graph.volume.set_property("volume", target_level);
            }
        });
        Ok(())
    }

    /// Sets the crossfade duration in milliseconds (0 - 8000 ms).
    pub fn set_crossfade_duration_ms(&self, duration_ms: u64) {
        self.inner.lock_safe().transport.crossfade_duration_ms = duration_ms.min(8000);
    }

    /// Returns the current crossfade duration in milliseconds.
    pub fn crossfade_duration_ms(&self) -> u64 {
        self.inner.lock_safe().transport.crossfade_duration_ms
    }
}

#[cfg(test)]
#[path = "fades_test.rs"]
mod tests;
