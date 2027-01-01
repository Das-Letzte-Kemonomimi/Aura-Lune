//! GStreamer bus handling (EOS, errors, tags), called by the playback ticker.

mod eos;

use super::*;
use domain::redact::redact_urls;

/// How long a seek may wait for the pipeline to start before playback goes on without it.
const DEFERRED_SEEK_TIMEOUT: Duration = Duration::from_secs(8);

impl AudioEngine {
    /// Polls the GStreamer bus for pending messages without blocking the thread,
    /// handles end of track (repeat / next / stop) and the fade-out before it.
    pub fn poll_events(&self) -> Vec<PlayerEvent> {
        let mut events = Vec::new();
        if let Some(bus) = self.graph.pipeline.bus() {
            while let Some(msg) = bus.pop() {
                self.handle_bus_message(&msg, &mut events);
            }
        }

        self.retry_deferred_eos(&mut events);
        self.sync_next_track(&mut events);

        self.drive_end_fade();
        self.check_deferred_seek_timeout();
        self.refresh_dither();
        self.park_pending_reverb();
        events
    }

    fn check_deferred_seek_timeout(&self) {
        {
            let transport = &mut self.inner.lock_safe().transport;
            let timed_out = transport
                .muted_for_seek_since
                .is_some_and(|since| since.elapsed() >= DEFERRED_SEEK_TIMEOUT);
            if !timed_out {
                return;
            }
            transport.muted_for_seek_since = None;
            transport.pending_seek = None;
            // The track plays from its start, not from the target.
            transport.rebase(Duration::ZERO, Duration::ZERO);
        }
        warn!("Timed out waiting for AsyncDone after deferred seek; restoring volume");
        self.unmute_after_seek();
    }

    /// Brings the volume back, unless a fade-in does that.
    fn unmute_after_seek(&self) {
        if !self.is_fading_in() {
            self.set_fade_level(self.fade_level());
        }
    }

    fn complete_deferred_seek_on_async_done(&self) {
        let (pos, started) = {
            let mut inner = self.inner.lock_safe();
            let transport = &mut inner.transport;
            if transport.muted_for_seek_since.is_none() || transport.state == PlaybackState::Stopped
            {
                return;
            }
            let Some(pos) = transport.pending_seek.take() else {
                transport.muted_for_seek_since = None;
                return;
            };
            (pos, self.play_point(&inner))
        };
        let seeked = elements::flush_seek(&self.graph.pipeline, pos);
        {
            let mut inner = self.inner.lock_safe();
            if self.play_point(&inner) != started {
                return;
            }
            inner.transport.muted_for_seek_since = None;
            let landed_at = match seeked {
                Ok(()) => pos,
                Err(err) => {
                    warn!("Deferred seek to {pos:?} failed ({err:?}); playing from start");
                    Duration::ZERO
                }
            };
            inner.transport.rebase(landed_at, landed_at);
        }
        self.unmute_after_seek();
    }

    fn handle_bus_message(&self, msg: &gst::Message, events: &mut Vec<PlayerEvent>) {
        use gst::MessageView;
        match msg.view() {
            MessageView::Eos(..) => {
                info!("Received the EOS message (end of stream)");
                self.handle_eos(events);
                events.push(PlayerEvent::Eos);
            }
            MessageView::DurationChanged(..) => {
                self.inner.lock_safe().transport.cached_duration = None;
            }
            MessageView::StreamStart(start) => {
                if let Some(group) = start.group_id() {
                    self.complete_handover(group, events);
                }
            }
            MessageView::Error(err) => self.handle_error(msg, err, events),
            MessageView::Warning(warn) => {
                let warn_msg = redact_urls(&format!(
                    "GStreamer Warning: {} ({:?})",
                    warn.error(),
                    warn.debug()
                ));
                warn!("{warn_msg}");
                events.push(PlayerEvent::Warning(warn_msg));
            }
            MessageView::Buffering(buffering) => {
                let percent = buffering.percent();
                debug!("Buffering: {percent}%");
                events.push(PlayerEvent::Buffering(percent));
            }
            MessageView::StateChanged(state_changed) => {
                if msg.src() != Some(self.graph.pipeline.upcast_ref()) {
                    return;
                }
                let map_state = |s: gst::State| match s {
                    gst::State::Playing => PlaybackState::Playing,
                    gst::State::Paused => PlaybackState::Paused,
                    _ => PlaybackState::Stopped,
                };
                let old = map_state(state_changed.old());
                let new = map_state(state_changed.current());
                if old != new {
                    debug!("Pipeline state change: {:?} -> {:?}", old, new);
                    events.push(PlayerEvent::StateChanged { old, new });
                }
            }
            MessageView::Tag(tag_msg) => {
                // Tags of the prepared or fading track belong to a song that is not current.
                if msg.src().is_some_and(|src| self.other_track(src).is_some()) {
                    return;
                }
                if let Some(text) = tag_text(&tag_msg.tags()) {
                    events.push(PlayerEvent::Tag(text));
                }
            }
            MessageView::AsyncDone(..) => {
                self.complete_deferred_seek_on_async_done();
            }
            _ => {}
        }
    }

    fn handle_error(
        &self,
        msg: &gst::Message,
        err: &gst::message::Error,
        events: &mut Vec<PlayerEvent>,
    ) {
        if msg.src().is_some_and(|src| self.reject_failed_next(src)) {
            warn!(
                "A track that is not playing failed to decode: {}",
                redact_urls(&err.error().to_string())
            );
            return;
        }
        // The details of a failed HTTP source quote the request URL, credentials included.
        let error_msg = redact_urls(&format!(
            "GStreamer error from {}: {} ({:?})",
            msg.src().map_or_default(GstObjectExt::path_string),
            err.error(),
            err.debug()
        ));
        error!("{error_msg}");
        if self.mark_errored() {
            events.push(PlayerEvent::Error(error_msg));
        }
    }
}

/// "Artist - Title" text from the stream tags (e.g. internet radio).
fn tag_text(tags: &gst::TagListRef) -> Option<String> {
    let title = tags.get::<gst::tags::Title>().map(|t| t.get().to_string());
    let artist = tags.get::<gst::tags::Artist>().map(|a| a.get().to_string());
    let text = match (artist, title) {
        (Some(a), Some(t)) => format!("{a} - {t}"),
        (None, Some(t)) => t,
        (Some(a), None) => a,
        (None, None) => return None,
    };
    (!text.is_empty()).then_some(text)
}

#[cfg(test)]
#[path = "bus_test.rs"]
mod tests;
