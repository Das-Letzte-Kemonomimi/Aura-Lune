//! The plain fade-out at the end of a track that cannot overlap with the next one: the volume
//! falls on an equal-power curve over the last half of the crossfade time. Driven by the playback
//! ticker.

use super::fades::{SILENT_LEVEL, equal_power_in};
use super::*;

impl AudioEngine {
    /// Lowers the volume as the track nears its end, and brings it back as soon as the fade no
    /// longer applies (seek back, crossfade turned off, a track put on the mixer, …).
    pub(super) fn drive_end_fade(&self) {
        // A fade-in owns the volume until it is done.
        if self.is_fading_in() || self.volume() <= SILENT_LEVEL {
            return;
        }
        let gain = {
            let mut inner = self.inner.lock_safe();
            // Pause, stop and a seek that is still prerolling set the volume themselves.
            if inner.transport.state != PlaybackState::Playing
                || inner.transport.muted_for_seek_since.is_some()
            {
                return;
            }
            let Some((_, rest)) = inner.position_and_rest() else {
                return;
            };
            let gain = self.end_fade_gain(&inner, rest);
            let was_fading = std::mem::replace(&mut inner.transport.end_fading, gain.is_some());
            if gain.is_none() && !was_fading {
                return;
            }
            gain.unwrap_or(1.0)
        };
        self.set_fade_level(self.fade_level() * gain);
    }

    /// The fade's gain with `left` of the track to go, or `None` outside the fade.
    fn end_fade_gain(&self, inner: &PipelineInner, left: Duration) -> Option<f64> {
        let fade = Duration::from_millis(inner.transport.crossfade_duration_ms / 2);
        if fade.is_zero()
            || left > fade
            || self.stop_after_current()
            || inner.is_looping_section()
            || inner.source.deck().is_some_and(deck::Deck::will_overlap)
        {
            return None;
        }
        let queue = self.queue.lock_safe();
        if queue.loop_mode == LoopMode::Track || queue.is_at_end() {
            return None;
        }
        Some(equal_power_in(left.as_secs_f64() / fade.as_secs_f64()))
    }
}
