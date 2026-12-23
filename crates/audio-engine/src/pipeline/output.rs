//! Output device selection: which device Aura-Lune plays into.
//!
//! The choice moves only this app's stream; the system default is never changed.

use super::*;
use crate::device::DeviceManager;

/// How long a restarted output may take to preroll before the seek is deferred.
const OUTPUT_PREROLL_TIMEOUT: Duration = Duration::from_millis(1500);

impl AudioEngine {
    /// The output device the user picked; `None` follows the system default.
    pub fn preferred_output_device(&self) -> Option<String> {
        self.preferred_output.lock_safe().clone()
    }

    /// The device the audio stream is connected to right now; `None` while nothing is playing,
    /// or when the output element cannot tell.
    pub fn active_output_device(&self) -> Option<String> {
        let (pipeline, sink) = self.output_elements();
        if pipeline.current_state() < gst::State::Paused {
            return None;
        }
        sink::active_output_device(&sink)
    }

    /// Whether the output element in use can be pointed at a particular device.
    pub fn supports_output_selection(&self) -> bool {
        sink::target_property(&self.output_elements().1).is_some()
    }

    /// Picks the output device (`None` = system default) and moves current playback there.
    pub fn set_output_device(&self, device: Option<String>) -> Result<(), AudioEngineError> {
        let _source_guard = self.source_lock.lock_safe();
        let (pipeline, sink) = self.output_elements();
        if sink::target_property(&sink).is_none() {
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

        if pipeline.current_state() == gst::State::Null {
            self.apply_output_target(&sink);
            return Ok(());
        }
        // The sinks only read their target while connecting: setting `device` on a playing
        // `pulsesink` leaves the stream where it is.
        self.restart_output_unlocked(&pipeline, None)
    }

    /// Remembers the output device without looking for it: at startup nothing plays yet, and it is
    /// applied when playback starts.
    pub fn prefer_output_device(&self, device: Option<String>) {
        *self.preferred_output.lock_safe() = device;
    }

    /// Takes the pipeline to `Null`. Always close the output through here: `wasapi2sink` forgets
    /// its volume with the stream, and the next one would start at full level.
    pub(super) fn close_output(
        &self,
        pipeline: &gst::Pipeline,
    ) -> Result<(), gst::StateChangeError> {
        let result = pipeline.set_state(gst::State::Null).map(|_| ());
        self.restore_stream_volume();
        result
    }

    /// Points an idle sink at the preferred device, or at the system default when there is no
    /// preference or the device is unplugged (the preference is kept for next time).
    /// Only call while the sink is in `Null`.
    pub(super) fn apply_output_target(&self, sink: &gst::Element) {
        let Some(property) = sink::target_property(sink) else {
            return;
        };
        let target = self
            .preferred_output_device()
            .filter(|name| DeviceManager::sink_exists(name));
        sink.set_property(property, target);
    }

    pub(super) fn output_elements(&self) -> (gst::Pipeline, gst::Element) {
        let inner = self.inner.lock_safe();
        (inner.pipeline.clone(), inner.sink.clone())
    }

    /// Reconnects the sink by restarting the pipeline in the same play state, at the same position
    /// or at `seek_to`. Callers must hold `self.source_lock`.
    /// Whether what is loaded can seek. A track is asked directly: a mixer answers "no" whatever
    /// feeds it.
    fn can_seek(&self, pipeline: &gst::Pipeline) -> bool {
        if let Some(deck) = &self.inner.lock_safe().source.deck {
            return deck.current.is_seekable();
        }
        let mut seeking = gst::query::Seeking::new(gst::Format::Time);
        pipeline.query(&mut seeking) && seeking.result().0
    }

    pub(super) fn restart_output_unlocked(
        &self,
        pipeline: &gst::Pipeline,
        seek_to: Option<Duration>,
    ) -> Result<(), AudioEngineError> {
        // Live radio cannot seek: it rejoins at "now".
        let seekable = seek_to.is_some() || self.can_seek(pipeline);

        self.bump_fade_generation();
        let (state, position, sink, volume, dsp, unused_reverb) = {
            let mut inner = self.inner.lock_safe();
            let pending = inner.transport.pending_seek.take();
            let position = seek_to
                .or(pending)
                .or_else(|| Self::calculate_media_position(&mut inner));
            inner.transport.deferred_seek_muted = false;
            inner.transport.deferred_seek_started_at = None;
            (
                inner.transport.state,
                position,
                inner.sink.clone(),
                inner.volume.clone(),
                inner.dsp.clone(),
                self.unused_reverb(&inner),
            )
        };

        volume.set_property("volume", 0.0f64);
        self.close_output(pipeline)?;
        Self::park_reverb(unused_reverb);
        self.rebuild_deck_unlocked()?;
        dsp.reset();
        self.clear_spectrum_sync();
        self.apply_output_target(&sink);

        if state == PlaybackState::Stopped {
            volume.set_property("volume", self.fade_level());
            return Ok(());
        }

        let resume_at = position.filter(|p| seekable && !p.is_zero());
        let deferred = match resume_at {
            Some(pos) => !Self::preroll_and_seek_unlocked(pipeline, pos, OUTPUT_PREROLL_TIMEOUT)?,
            None => false,
        };
        {
            let mut inner = self.inner.lock_safe();
            let base = resume_at.unwrap_or(Duration::ZERO);
            inner.transport.base_media_pos = base;
            inner.transport.base_sink_pts = base;
            if deferred {
                // Stay muted until `MessageView::AsyncDone` applies the seek.
                inner.transport.pending_seek = resume_at;
                inner.transport.deferred_seek_muted = true;
                inner.transport.deferred_seek_started_at = Some(Instant::now());
            }
        }

        pipeline.set_state(if state == PlaybackState::Playing {
            gst::State::Playing
        } else {
            gst::State::Paused
        })?;
        if !deferred {
            volume.set_property("volume", self.fade_level());
        }
        Ok(())
    }
}
