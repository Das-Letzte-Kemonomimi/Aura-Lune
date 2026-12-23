//! GStreamer bus handling (EOS, errors, tags, spectrum), called by the playback ticker.

use super::*;
use domain::redact::redact_urls;

impl AudioEngine {
    /// Polls the GStreamer bus for pending messages without blocking the thread,
    /// handles end of track (repeat / next / stop) and the fade-out before it.
    pub fn poll_events(&self) -> Vec<PlayerEvent> {
        let mut events = Vec::new();
        let pipeline = self.inner.lock_safe().pipeline.clone();
        let mut spectrum_msgs: Vec<gst::Message> = Vec::new();

        if let Some(bus) = pipeline.bus() {
            while let Some(msg) = bus.pop() {
                if self.is_spectrum_message(&msg) {
                    spectrum_msgs.push(msg);
                    continue;
                }
                self.handle_bus_message(&pipeline, &msg, &mut events);
            }
        }

        self.sync_next_track(&mut events);

        if let Some(spectrum) = self.release_heard_spectrum(spectrum_msgs) {
            events.push(PlayerEvent::Spectrum(spectrum));
        }

        self.drive_end_fade();
        self.check_deferred_seek_timeout();
        events
    }

    fn check_deferred_seek_timeout(&self) {
        let timed_out_pipeline = {
            let mut inner = self.inner.lock_safe();
            let timed_out = inner.transport.deferred_seek_muted
                && inner
                    .transport
                    .deferred_seek_started_at
                    .is_some_and(|t| t.elapsed() >= Duration::from_secs(8));
            if timed_out {
                inner.transport.deferred_seek_muted = false;
                inner.transport.deferred_seek_started_at = None;
                inner.transport.pending_seek = None;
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

    /// Queues the new analyser messages by stream time and returns the bands of the one
    /// the sink is playing now. The analyser sits upstream of the sink's ring buffer, so
    /// its messages arrive before their audio is heard (measured: 0.7-0.8 s when it sat
    /// before the 600 ms queue, still 0.1-1.7 s after it depending on the sink buffer);
    /// emitting them on arrival made the bars run ahead.
    fn release_heard_spectrum(&self, msgs: Vec<gst::Message>) -> Option<Vec<f32>> {
        if msgs.is_empty() && self.spectrum_sync.lock_safe().is_empty() {
            return None; // visualiser off: skip the position query
        }
        let heard = Self::query_raw_sink_position(&self.inner.lock_safe());
        let mut sync = self.spectrum_sync.lock_safe();
        let mut untimed = None;
        for msg in msgs {
            match msg.structure().and_then(spectrum_frame_time) {
                Some(at) => sync.push(at, msg),
                // No timestamps: fall back to showing it on arrival.
                None => untimed = Some(msg),
            }
        }
        let msg = heard.and_then(|pos| sync.release(pos)).or(untimed)?;
        drop(sync);
        let sample_rate = match self.analyser_rate.load(Ordering::Relaxed) {
            0 => crate::spectrum::DEFAULT_SAMPLE_RATE,
            rate => rate,
        };
        let mut bands = self.display_bands.lock_safe();
        msg.structure()
            .and_then(|s| spectrum_from_structure(s, sample_rate, &mut bands))
    }

    /// Drops pending spectrum frames (playback stopped).
    pub(super) fn clear_spectrum_sync(&self) {
        self.spectrum_sync.lock_safe().clear();
    }

    fn is_spectrum_message(&self, msg: &gst::Message) -> bool {
        matches!(
            msg.view(),
            gst::MessageView::Element(elem_msg)
                if elem_msg
                    .structure()
                    .is_some_and(|s| s.name() == "spectrum")
        )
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
                self.mark_errored();
                events.push(PlayerEvent::Error(error_msg));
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

    /// End of track: "stop after current", repeat, or move to the next one.
    pub(super) fn handle_eos(&self, events: &mut Vec<PlayerEvent>) {
        // A manual Next/Previous is already moving the queue (its fade-out can span the end of the
        // track); advancing here as well would skip a song.
        if self.manual_switches.load(Ordering::SeqCst) > 0 {
            info!("End of track during a manual track switch; the switch owns the queue");
            return;
        }
        // The "Stop After Current Track" flag (foobar2000 classic) is one-shot.
        if self.stop_after_current.swap(false, Ordering::SeqCst) {
            info!(
                "'Stop After Current Track' is active; stopping the audio pipeline instead of moving to the next track"
            );
            let old_state = self.inner.lock_safe().transport.state;
            let _ = self.stop();
            events.push(PlayerEvent::StateChanged {
                old: old_state,
                new: PlaybackState::Stopped,
            });
            return;
        }

        let (loop_mode, queue_is_empty) = {
            let q = self.queue.lock_safe();
            (q.loop_mode, q.items.is_empty())
        };
        match loop_mode {
            // Global repeat of the current track, wherever it was started from.
            LoopMode::Track => self.replay_current("LoopMode::Track", events),
            // A single track outside the queue with repeat-all on.
            LoopMode::Queue if queue_is_empty => {
                self.replay_current("LoopMode::Queue (single track)", events)
            }
            _ => self.advance_after_eos(events),
        }
    }

    /// Plays the current track again from the start (`PlayerEvent::TrackLooped`).
    fn replay_current(&self, reason: &str, events: &mut Vec<PlayerEvent>) {
        // The stem mix has no file that could be loaded again, but it is all still there.
        if self.is_stems_active() {
            info!("{reason}: starting the stem mix over");
            match self.seek(Duration::ZERO) {
                Ok(()) => events.push(PlayerEvent::TrackLooped),
                Err(e) => {
                    let message = format!("Failed to repeat the stem mix: {e}");
                    error!("{message}");
                    self.mark_stopped();
                    events.push(PlayerEvent::Error(message));
                }
            }
            return;
        }
        let Some(uri) = self.inner.lock_safe().source.current_uri.clone() else {
            warn!("{} is active, but there is no URI to repeat", reason);
            self.mark_stopped();
            return;
        };
        // A remote track would resolve over the network here, on the ticker thread: hand it to the
        // host instead (see `finish_replay`).
        if self.defer_remote_eos.load(Ordering::Relaxed) && uri.starts_with("auralune-provider://")
        {
            info!(
                "{}: deferring the remote repeat to the background loader",
                reason
            );
            self.mark_stopped();
            events.push(PlayerEvent::ReplayPending(uri));
            return;
        }
        info!(
            "{}: reloading and replaying the track from the start: {}",
            reason, uri
        );
        if let Err(e) = self.load_uri(&uri) {
            let message = redact_urls(&format!("Failed to repeat track: {e}"));
            error!("{message}");
            self.mark_stopped();
            events.push(PlayerEvent::Error(message));
        } else if let Err(e) = self.play() {
            let message = redact_urls(&format!("Failed to play repeated track: {e}"));
            error!("{message}");
            self.mark_stopped();
            events.push(PlayerEvent::Error(message));
        } else {
            events.push(PlayerEvent::TrackLooped);
        }
    }

    /// Automatically moves to the next track in the queue, fading it in if a crossfade is set.
    /// This is the path for tracks that could not be joined to the previous one.
    fn advance_after_eos(&self, events: &mut Vec<PlayerEvent>) {
        const MAX_ATTEMPTS: usize = 3;
        self.mark_stopped();
        let defer_remote = self.defer_remote_eos.load(Ordering::Relaxed);

        for _attempt in 0..MAX_ATTEMPTS {
            let next_item = self.queue.lock_safe().next().cloned();
            let Some(item) = next_item else {
                let _ = self.stop();
                return;
            };
            if defer_remote && item.uri.starts_with("auralune-provider://") {
                info!(
                    "Queue: deferring remote EOS transition to background loader: {}",
                    item.title
                );
                events.push(PlayerEvent::AdvancePending(item));
                return;
            }
            match self.load_uri_checked(&item.uri) {
                Ok(false) => return,
                Ok(true) => {
                    let (crossfade_ms, user_vol) = {
                        let inner = self.inner.lock_safe();
                        (inner.transport.crossfade_duration_ms, self.volume())
                    };
                    if crossfade_ms > 0 && user_vol > 0.001 {
                        let _ =
                            self.play_with_fade_duration(Duration::from_millis(crossfade_ms / 2));
                    } else {
                        let _ = self.play();
                    }
                    info!(
                        "Queue: automatic transition after EOS to track: {}",
                        item.title
                    );
                    return;
                }
                Err(e) => {
                    error!(
                        "{}",
                        redact_urls(&format!(
                            "Failed to load the next track after EOS ({}): {e}",
                            item.uri
                        ))
                    );
                    events.push(PlayerEvent::Error(redact_urls(&format!(
                        "Failed to load {}: {e}",
                        item.title
                    ))));
                }
            }
        }
        let _ = self.stop();
    }

    fn mark_stopped(&self) {
        self.inner.lock_safe().transport.state = PlaybackState::Stopped;
    }

    /// Resets pipeline + `current_uri` after a fatal source/stream error while preserving the queue,
    /// so a subsequent Play cleanly re-invokes `load_uri` and re-resolves dynamic stream URLs.
    fn mark_errored(&self) {
        self.bump_fade_generation();
        let pipeline = {
            let mut inner = self.inner.lock_safe();
            inner.transport.state = PlaybackState::Stopped;
            inner.source.current_uri = None;
            inner.transport.cached_duration = None;
            inner.transport.base_media_pos = Duration::ZERO;
            inner.transport.base_sink_pts = Duration::ZERO;
            inner.transport.pending_seek = None;
            inner.transport.deferred_seek_muted = false;
            inner.transport.deferred_seek_started_at = None;
            inner.transport.source_gen = inner.transport.source_gen.wrapping_add(1);
            self.source_gen
                .store(inner.transport.source_gen, Ordering::SeqCst);
            inner.pipeline.clone()
        };
        let _ = self.close_output(&pipeline);
        self.clear_spectrum_sync();
    }
}

/// Mid-point of a spectrum message's analysis interval in stream time
/// (`stream-time + duration / 2`), the same timeline the sink position query reports.
fn spectrum_frame_time(structure: &gst::StructureRef) -> Option<Duration> {
    let stream_time = structure.get::<u64>("stream-time").ok()?;
    if stream_time == u64::MAX {
        return None; // GST_CLOCK_TIME_NONE
    }
    let duration = structure
        .get::<u64>("duration")
        .ok()
        .filter(|&d| d != u64::MAX)
        .unwrap_or(0);
    Some(Duration::from_nanos(
        stream_time.saturating_add(duration / 2),
    ))
}

/// Follows the sample rate of the analyser's input (needed to map FFT bins to Hz); 0 = unknown.
pub(super) fn watch_analyser_rate(spectrum: &gst::Element) -> Arc<AtomicU32> {
    let rate = Arc::new(AtomicU32::new(0));
    let from_caps = Arc::clone(&rate);
    if let Some(pad) = spectrum.static_pad("sink") {
        pad.add_probe(gst::PadProbeType::EVENT_DOWNSTREAM, move |_, info| {
            if let Some(gst::EventView::Caps(caps)) = info.event().map(|event| event.view()) {
                let rate = caps
                    .caps()
                    .structure(0)
                    .and_then(|s| s.get::<i32>("rate").ok())
                    .map_or(0, |rate| rate.max(0) as u32);
                from_caps.store(rate, Ordering::Relaxed);
            }
            gst::PadProbeReturn::Ok
        });
    }
    rate
}

/// Builds the stereo spectrum (left channel bands, then right) from the `magnitude` field of a
/// `spectrum` message:
///
/// - two or more channels → true stereo (L + R),
/// - one channel or a flat list → mono duplicated to both channels,
/// - no data → `None`.
fn spectrum_from_structure(
    structure: &gst::StructureRef,
    sample_rate: u32,
    bands: &mut crate::spectrum::DisplayBands,
) -> Option<Vec<f32>> {
    if structure.name() != "spectrum" {
        return None;
    }
    let magnitude = values_of(structure.value("magnitude").ok()?)?;
    let mut spectrum = Vec::with_capacity(2 * crate::spectrum::DISPLAY_BANDS);
    let mut append = |levels: &[glib::SendValue], out: &mut Vec<f32>| {
        bands.append(levels.len(), sample_rate, |bin| decibels(&levels[bin]), out);
    };
    let mut channels = magnitude.iter().map_while(|channel| values_of(channel));
    match (channels.next(), channels.next()) {
        (Some(left), Some(right)) => {
            append(left, &mut spectrum);
            append(right, &mut spectrum);
        }
        (mono, _) => {
            append(mono.unwrap_or(magnitude), &mut spectrum);
            spectrum.extend_from_within(..);
        }
    }
    (!spectrum.is_empty()).then_some(spectrum)
}

/// The elements of a GStreamer list or array.
fn values_of(value: &glib::Value) -> Option<&[glib::SendValue]> {
    if let Ok(list) = value.get::<gst::ListRef>() {
        return Some(list.as_slice());
    }
    Some(value.get::<gst::ArrayRef>().ok()?.as_slice())
}

fn decibels(value: &glib::Value) -> f32 {
    value
        .get::<f32>()
        .or_else(|_| value.get::<f64>().map(|db| db as f32))
        .unwrap_or(crate::spectrum::SPECTRUM_FLOOR_DB)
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
