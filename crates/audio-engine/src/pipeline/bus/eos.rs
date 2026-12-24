//! What happens when a track ends or fails.

use super::*;

impl AudioEngine {
    /// End of track: "stop after current", repeat, or move to the next one.
    pub(crate) fn handle_eos(&self, events: &mut Vec<PlayerEvent>) {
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
    pub(super) fn replay_current(&self, reason: &str, events: &mut Vec<PlayerEvent>) {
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
    ///
    /// Waits for a load, seek or output change in progress. `false` when that replaced the source:
    /// the error belongs to the old one, and the new one must keep playing.
    pub(super) fn mark_errored(&self) -> bool {
        let failed_source = self.source_gen.load(Ordering::SeqCst);
        let _source_guard = self.source_lock.lock_safe();
        if self.source_gen.load(Ordering::SeqCst) != failed_source {
            return false;
        }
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
        true
    }
}
