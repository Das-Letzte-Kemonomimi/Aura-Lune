//! Output device selection: which device Aura-Lune plays into.
//!
//! The choice moves only this app's stream; the system default is never changed.

use super::*;
use crate::device::DeviceManager;

impl AudioEngine {
    /// The output device the user picked; `None` follows the system default.
    pub fn preferred_output_device(&self) -> Option<String> {
        self.preferred_output.lock_safe().clone()
    }

    /// The device the audio stream is connected to right now; `None` while nothing is playing,
    /// or when the output element cannot tell.
    pub fn active_output_device(&self) -> Option<String> {
        if self.graph.pipeline.current_state() < gst::State::Paused {
            return None;
        }
        sink::active_output_device(&self.graph.sink)
    }

    /// Whether the output element in use can be pointed at a particular device.
    pub fn supports_output_selection(&self) -> bool {
        sink::target_property(&self.graph.sink).is_some()
    }

    /// Picks the output device (`None` = system default) and moves current playback there.
    pub fn set_output_device(&self, device: Option<String>) -> Result<(), AudioEngineError> {
        let _source_guard = self.source_lock.lock_safe();
        if !self.supports_output_selection() {
            return match device {
                Some(_) => Err(AudioEngineError::Validation(
                    "This audio output cannot be pointed at a device".to_string(),
                )),
                None => Ok(()),
            };
        }
        info!(
            "Output device: {}",
            device.as_deref().unwrap_or("system default")
        );
        *self.preferred_output.lock_safe() = device;

        if self.graph.pipeline.current_state() == gst::State::Null {
            self.apply_output_target();
            return Ok(());
        }
        // The sinks only read their target while connecting: setting `device` on a playing
        // `pulsesink` leaves the stream where it is.
        self.restart_output_unlocked(None)
    }

    /// Remembers the output device without looking for it: at startup nothing plays yet, and it is
    /// applied when playback starts.
    pub fn prefer_output_device(&self, device: Option<String>) {
        *self.preferred_output.lock_safe() = device;
    }

    /// Takes the pipeline to `Null`. Always close the output through here: `wasapi2sink` forgets
    /// its volume with the stream, and the next one would start at full level.
    pub(super) fn close_output(&self) -> Result<(), gst::StateChangeError> {
        let result = self.graph.pipeline.set_state(gst::State::Null).map(|_| ());
        self.restore_stream_volume();
        self.park_unused_reverb();
        result
    }

    /// Points an idle sink at the preferred device, or at the system default when there is no
    /// preference or the device is unplugged (the preference is kept for next time).
    /// Only call while the sink is in `Null`.
    pub(super) fn apply_output_target(&self) {
        let sink = &self.graph.sink;
        let Some(property) = sink::target_property(sink) else {
            return;
        };
        let target = self
            .preferred_output_device()
            .filter(|name| DeviceManager::sink_exists(name));
        sink.set_property(property, target);
    }

    /// Whether what is loaded can seek. A track is asked directly: a mixer answers "no" whatever
    /// feeds it.
    pub(super) fn can_seek(&self) -> bool {
        if let Some(deck) = self.inner.lock_safe().source.deck() {
            return deck.current.is_seekable();
        }
        let mut seeking = gst::query::Seeking::new(gst::Format::Time);
        self.graph.pipeline.query(&mut seeking) && seeking.result().0
    }

    /// Reconnects the sink by restarting the pipeline in the same play state, at the same position
    /// or at `seek_to`. Callers must hold `self.source_lock`.
    pub(super) fn restart_output_unlocked(
        &self,
        seek_to: Option<Duration>,
    ) -> Result<(), AudioEngineError> {
        // Live radio cannot seek: it rejoins at "now".
        let seekable = seek_to.is_some() || self.can_seek();

        self.bump_fade_generation();
        let (state, position) = {
            let mut inner = self.inner.lock_safe();
            inner.transport.muted_for_seek_since = None;
            let pending = inner.transport.pending_seek.take();
            let position = seek_to
                .or(pending)
                .unwrap_or_else(|| inner.media_position());
            (inner.transport.state, position)
        };
        self.set_fade_level(0.0);
        self.close_output()?;
        self.rebuild_deck_unlocked()?;
        self.graph.dsp.reset();
        self.apply_output_target();
        let state = match state {
            PlaybackState::Stopped => {
                self.set_fade_level(self.fade_level());
                return Ok(());
            }
            PlaybackState::Playing => gst::State::Playing,
            PlaybackState::Paused => gst::State::Paused,
        };

        let is_in_place = if seekable && !position.is_zero() {
            self.preroll_at(position)?
        } else {
            let mut inner = self.inner.lock_safe();
            inner.transport.rebase(Duration::ZERO, Duration::ZERO);
            true
        };
        self.graph.pipeline.set_state(state)?;
        if is_in_place {
            self.set_fade_level(self.fade_level());
        }
        Ok(())
    }
}
