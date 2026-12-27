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
        let pipeline = self.inner.lock_safe().pipeline.clone();

        if let Some(bus) = pipeline.bus() {
            while let Some(msg) = bus.pop() {
                self.handle_bus_message(&pipeline, &msg, &mut events);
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
        let timed_out_pipeline = {
            let mut inner = self.inner.lock_safe();
            let timed_out = inner.transport.deferred_seek_muted
                && inner
                    .transport
                    .deferred_seek_started_at
                    .is_some_and(|t| t.elapsed() >= DEFERRED_SEEK_TIMEOUT);
            if timed_out {
                inner.transport.deferred_seek_muted = false;
                inner.transport.deferred_seek_started_at = None;
                inner.transport.pending_seek = None;
                // The track plays from its start, not from the target.
                inner.transport.base_media_pos = Duration::ZERO;
                inner.transport.base_sink_pts = Duration::ZERO;
                Some(inner.volume.clone())
            } else {
                None
            }
        };
        if let Some(volume) = timed_out_pipeline {
            warn!("Timed out waiting for AsyncDone after deferred seek; restoring volume");
            if !self.is_fading_in() {
                volume.set_property("volume", self.fade_level());
            }
        }
    }

    fn complete_deferred_seek_on_async_done(&self) {
        let pending = {
            let mut inner = self.inner.lock_safe();
            if !inner.transport.deferred_seek_muted
                || inner.transport.state == PlaybackState::Stopped
            {
                return;
            }
            let Some(pos) = inner.transport.pending_seek.take() else {
                inner.transport.deferred_seek_muted = false;
                inner.transport.deferred_seek_started_at = None;
                return;
            };
            (
                pos,
                inner.pipeline.clone(),
                inner.volume.clone(),
                inner.transport.source_gen,
                inner.transport.seek_seq,
            )
        };
        let (pos, pipeline, volume, start_source_gen, start_seek_seq) = pending;
        let position_ns = gst::ClockTime::from_nseconds(pos.as_nanos() as u64);
        let seek_res = pipeline.seek_simple(
            gst::SeekFlags::FLUSH | gst::SeekFlags::KEY_UNIT,
            position_ns,
        );
        let level = {
            let mut inner = self.inner.lock_safe();
            if inner.transport.source_gen != start_source_gen
                || inner.transport.seek_seq != start_seek_seq
            {
                return;
            }
            inner.transport.deferred_seek_muted = false;
            inner.transport.deferred_seek_started_at = None;
            if let Err(err) = seek_res {
                warn!(
                    "Deferred seek to {:?} on AsyncDone failed ({:?}); playing from start",
                    pos, err
                );
                inner.transport.base_media_pos = Duration::ZERO;
                inner.transport.base_sink_pts = Duration::ZERO;
            } else {
                inner.transport.base_media_pos = pos;
                inner.transport.base_sink_pts = pos;
                debug!("Applied deferred seek to {:?} on AsyncDone", pos);
            }
            (!self.is_fading_in()).then(|| self.fade_level())
        };
        if let Some(level) = level {
            volume.set_property("volume", level);
        }
    }

    fn handle_bus_message(
        &self,
        pipeline: &gst::Pipeline,
        msg: &gst::Message,
        events: &mut Vec<PlayerEvent>,
    ) {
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
            MessageView::Error(err) => {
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
                    msg.src()
                        .map(|s| s.path_string().to_string())
                        .unwrap_or_default(),
                    err.error(),
                    err.debug()
                ));
                error!("{}", error_msg);
                if self.mark_errored() {
                    events.push(PlayerEvent::Error(error_msg));
                }
            }
            MessageView::Warning(warn) => {
                let warn_msg = redact_urls(&format!(
                    "GStreamer Warning: {} ({:?})",
                    warn.error(),
                    warn.debug()
                ));
                warn!("{}", warn_msg);
                events.push(PlayerEvent::Warning(warn_msg));
            }
            MessageView::Buffering(buffering) => {
                let percent = buffering.percent();
                debug!("Buffering: {}%", percent);
                events.push(PlayerEvent::Buffering(percent));
            }
            MessageView::StateChanged(state_changed) => {
                let pipeline_obj: &gst::Object = pipeline.upcast_ref();
                if msg.src() != Some(pipeline_obj) {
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
                if msg.src().is_some_and(|src| self.is_from_other_track(src)) {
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
