//! Playback queue: edits and track transitions (next/previous/index).

use super::crossfade::Crossfade;
use super::*;
use domain::queue::{QueueCleanupAction, QueueCursor, QueueMutationAck};
use std::collections::HashSet;

impl AudioEngine {
    /// Runs `f` on a borrowed reference to the queue without cloning it.
    pub fn with_queue<R>(&self, f: impl FnOnce(&PlaybackQueue) -> R) -> R {
        let q = self.queue.lock_safe();
        f(&q)
    }

    /// Returns a compact acknowledgment of the current queue revision and cursor.
    pub fn queue_ack(&self) -> QueueMutationAck {
        self.queue.lock_safe().ack()
    }

    /// Returns only the shuffle order, cursor, and revision without cloning queue items.
    pub fn queue_shuffle_order(&self) -> (Vec<usize>, usize, u64) {
        let q = self.queue.lock_safe();
        (q.shuffle_order.clone(), q.shuffle_cursor, q.items_revision)
    }

    /// Returns a clone of the current queue item without cloning the full queue.
    pub fn current_item(&self) -> Option<QueueItem> {
        self.queue.lock_safe().current_item().cloned()
    }

    /// Returns a copy of the current playback queue state.
    pub fn queue(&self) -> PlaybackQueue {
        self.queue.lock_safe().clone()
    }

    /// Enables delegating `auralune-provider://` EOS transitions via `PlayerEvent::AdvancePending`
    /// so `poll_events` never blocks on network/yt-dlp resolution.
    pub fn set_defer_remote_eos(&self, defer: bool) {
        self.defer_remote_eos.store(defer, Ordering::Relaxed);
    }

    /// Replaces the queue contents and optionally starts playing from the given index.
    pub fn set_queue(
        &self,
        items: Vec<QueueItem>,
        start_index: Option<usize>,
    ) -> Result<Option<QueueItem>, AudioEngineError> {
        self.set_queue_with_position(items, start_index, None)
    }

    /// Replaces the queue contents and optionally starts playing from `start_index` at `start_position`.
    pub fn set_queue_with_position(
        &self,
        items: Vec<QueueItem>,
        start_index: Option<usize>,
        start_position: Option<Duration>,
    ) -> Result<Option<QueueItem>, AudioEngineError> {
        let _manual_switch = self.begin_manual_switch();
        let ctx = self.switch_context();
        let active_item = {
            let mut q = self.queue.lock_safe();
            q.set_items(items, start_index);
            q.current_item().cloned()
        };

        if let Some(item) = &active_item {
            self.fade_out_before_switch(&ctx, ANTI_POP_FADE);
            // The previous queue is gone, so there is no song to go back to: a failed load stops cleanly.
            if self.load_for_switch(&ctx, None, &item.uri)? {
                if let Some(pos) = clamp_start(item, start_position) {
                    self.seek(pos)?;
                }
                self.play_with_fade(true)?;
            }
        }
        Ok(active_item)
    }

    /// Appends `items` to the queue without clearing prior history/shuffle order and plays `offset`.
    pub fn append_and_play(
        &self,
        items: Vec<QueueItem>,
        offset: usize,
        start_position: Option<Duration>,
    ) -> Result<Option<QueueItem>, AudioEngineError> {
        let _manual_switch = self.begin_manual_switch();
        let ctx = self.switch_context();
        let (cursor, active_item) = {
            let mut q = self.queue.lock_safe();
            let cursor = q.cursor();
            (cursor, q.append_and_select(items, offset).cloned())
        };

        if let Some(item) = &active_item {
            self.fade_out_before_switch(&ctx, ANTI_POP_FADE);
            if self.load_for_switch(&ctx, Some(&cursor), &item.uri)? {
                if let Some(pos) = clamp_start(item, start_position) {
                    self.seek(pos)?;
                }
                self.play_with_fade(true)?;
            }
        }
        Ok(active_item)
    }

    /// Plays `item` on its own, without adding it to the queue ("single track" playback).
    /// A queued copy of the same song becomes the current row instead.
    pub fn play_single(&self, item: QueueItem) -> Result<Option<QueueItem>, AudioEngineError> {
        let _manual_switch = self.begin_manual_switch();
        let ctx = self.switch_context();
        let (cursor, active_item) = {
            let mut q = self.queue.lock_safe();
            let cursor = q.cursor();
            q.set_active_item(item);
            (cursor, q.current_item().cloned())
        };

        if let Some(item) = &active_item {
            self.fade_out_before_switch(&ctx, ANTI_POP_FADE);
            if self.load_for_switch(&ctx, Some(&cursor), &item.uri)? {
                self.play_with_fade(true)?;
            }
        }
        Ok(active_item)
    }

    /// Restores the queue items and index without loading or playing anything in GStreamer (safe app start).
    pub fn restore_queue(&self, items: Vec<QueueItem>, current_index: Option<usize>) {
        let mut q = self.queue.lock_safe();
        q.set_items(items, current_index);
    }

    /// Restores the "queue was cleared by the user" flag, so Autoplay stays off after a restart
    /// until songs are added again. Call it after [`Self::restore_queue`].
    pub fn restore_cleared_by_user(&self, cleared: bool) {
        self.queue.lock_safe().cleared_by_user = cleared;
    }

    /// Restores the place a removed playing track left in the queue. Call it after the shuffle
    /// mode is restored and before the session reactivates the track.
    pub fn restore_vacated_slot(&self, slot: Option<usize>) {
        let mut q = self.queue.lock_safe();
        q.restore_vacated_slot(slot);
    }

    /// Updates missing/placeholder metadata (`title`, `artist`, `album`, `duration_ms`) on queue items matching `uri`.
    pub fn update_item_metadata_by_uri(
        &self,
        uri: &str,
        title: Option<&str>,
        artist: Option<&str>,
        album: Option<&str>,
        duration_ms: Option<u64>,
    ) -> bool {
        let mut q = self.queue.lock_safe();
        q.update_item_metadata_by_uri(uri, title, artist, album, duration_ms)
    }

    /// Sets or adds the current active track to the queue.
    pub fn set_active_item(&self, item: QueueItem) {
        let mut q = self.queue.lock_safe();
        q.set_active_item(item);
    }

    /// Appends a track to the end of the current queue.
    pub fn add_to_queue(&self, item: QueueItem) -> QueueMutationAck {
        let mut q = self.queue.lock_safe();
        q.add_item(item);
        q.ack()
    }

    /// Appends multiple tracks to the end of the current queue, rebuilding shuffle order once.
    pub fn extend_queue(&self, items: Vec<QueueItem>) {
        if items.is_empty() {
            return;
        }
        let mut q = self.queue.lock_safe();
        q.extend(items);
    }

    /// Inserts a track to play next, after the current one.
    pub fn add_next_to_queue(&self, item: QueueItem) -> QueueMutationAck {
        let mut q = self.queue.lock_safe();
        q.add_next(item);
        q.ack()
    }

    /// Removes a track from the queue by its unique ID.
    pub fn remove_from_queue(&self, id: &str) -> Option<QueueItem> {
        let mut q = self.queue.lock_safe();
        q.remove_item(id)
    }

    /// Removes a track by ID and returns the resulting compact queue acknowledgment.
    pub fn remove_from_queue_ack(&self, id: &str) -> QueueMutationAck {
        let mut q = self.queue.lock_safe();
        q.remove_item(id);
        q.ack()
    }

    /// Removes multiple tracks by ID in a single pass.
    pub fn remove_items_from_queue(&self, ids: &HashSet<String>) -> QueueMutationAck {
        let mut q = self.queue.lock_safe();
        q.remove_items(ids);
        q.ack()
    }

    /// Moves a track within the queue.
    pub fn move_in_queue(&self, from: usize, to: usize) -> bool {
        let mut q = self.queue.lock_safe();
        q.move_item(from, to)
    }

    /// Moves a track within the queue and returns the compact acknowledgment.
    pub fn move_in_queue_ack(&self, from: usize, to: usize) -> QueueMutationAck {
        let mut q = self.queue.lock_safe();
        q.move_item(from, to);
        q.ack()
    }

    /// Moves a batch of indices to `insert_slot` (`0..=len`) and returns the compact acknowledgment.
    pub fn move_items_in_queue(
        &self,
        from_indices: &[usize],
        insert_slot: usize,
    ) -> QueueMutationAck {
        let mut q = self.queue.lock_safe();
        q.move_items(from_indices, insert_slot);
        q.ack()
    }

    /// Reorders positions inside `shuffle_order` (`0..=len`) and returns the compact acknowledgment.
    pub fn move_shuffle_items_in_queue(
        &self,
        from_positions: &[usize],
        insert_slot: usize,
    ) -> QueueMutationAck {
        let mut q = self.queue.lock_safe();
        q.move_shuffle_items(from_positions, insert_slot);
        q.ack()
    }

    /// Runs a bulk queue cleanup operation and returns the compact acknowledgment.
    pub fn cleanup_queue(&self, action: QueueCleanupAction) -> QueueMutationAck {
        let mut q = self.queue.lock_safe();
        q.cleanup(action);
        q.ack()
    }

    /// Puts `items` back as the queue without loading anything; the song playing now keeps playing
    /// (see [`PlaybackQueue::restore_items`]). Undo for clear and remove.
    pub fn restore_queue_items(&self, items: Vec<QueueItem>) -> QueueMutationAck {
        let mut q = self.queue.lock_safe();
        q.restore_items(items);
        q.ack()
    }

    /// Clears the whole playback queue.
    pub fn clear_queue(&self) -> QueueMutationAck {
        let mut q = self.queue.lock_safe();
        q.clear();
        q.ack()
    }

    /// Returns a copy of the current track in the playback queue.
    pub fn current_queue_item(&self) -> Option<QueueItem> {
        let q = self.queue.lock_safe();
        q.current_item().cloned()
    }

    /// Plays the track at the given queue index.
    pub fn play_index(&self, index: usize) -> Result<Option<QueueItem>, AudioEngineError> {
        self.play_index_at(index, None)
    }

    /// Plays the track at `index`, optionally seeking silently to `start_position` before playback.
    pub fn play_index_at(
        &self,
        index: usize,
        start_position: Option<Duration>,
    ) -> Result<Option<QueueItem>, AudioEngineError> {
        let _manual_switch = self.begin_manual_switch();
        // Lock order: `inner` may be held while taking `queue`, but never the reverse.
        // Take a snapshot of the engine state first (lock released), then modify the queue.
        let (fade_level, is_playing, volume, current_uri) = {
            let inner = self.inner.lock_safe();
            (
                self.fade_level(),
                inner.pipeline.current_state() == gst::State::Playing,
                inner.volume.clone(),
                inner.current_uri.clone(),
            )
        };
        let (cursor, item, is_same_track) = {
            let mut q = self.queue.lock_safe();
            let cursor = q.cursor();
            let item = q.select_index(index).cloned();
            let is_same = match (&item, &current_uri) {
                (Some(it), Some(cur)) => &it.uri == cur,
                _ => false,
            };
            (cursor, item, is_same)
        };

        if let Some(item) = &item {
            let target_pos = clamp_start(item, start_position).unwrap_or(Duration::ZERO);
            if is_same_track {
                if is_playing {
                    // Same track and already playing: seek to target position and keep volume nominal
                    self.seek(target_pos)?;
                    volume.set_property("volume", fade_level);
                } else {
                    if !target_pos.is_zero() {
                        self.seek(target_pos)?;
                    }
                    self.play_with_fade(true)?;
                }
            } else {
                // Quick anti-pop ramp when a queue track is clicked directly:
                // removes DAC clicks without adding latency or freezing the UI.
                self.fade_out_before_switch(
                    &SwitchContext {
                        crossfade_ms: 0,
                        fade_level,
                        is_playing,
                        volume: volume.clone(),
                    },
                    ANTI_POP_FADE,
                );
                let switch_ctx = SwitchContext {
                    crossfade_ms: 0,
                    fade_level,
                    is_playing,
                    volume: volume.clone(),
                };
                if self.load_for_switch(&switch_ctx, Some(&cursor), &item.uri)? {
                    if !target_pos.is_zero() {
                        self.seek(target_pos)?;
                    }
                    self.play_with_fade(true)?;
                }
            }
        }
        Ok(item)
    }

    /// Loads and starts an item emitted by `PlayerEvent::AdvancePending` outside `poll_events`,
    /// retrying up to 2 additional queue items on error. Returns `Ok(None)` if superseded.
    pub fn finish_eos_advance(
        &self,
        initial_item: QueueItem,
    ) -> Result<Option<QueueItem>, AudioEngineError> {
        // The user may have picked another song before this transition got to run.
        if !self.is_current_queue_item(&initial_item.id) {
            return Ok(None);
        }
        let load_gen_before = self.load_generation.load(Ordering::SeqCst);
        let mut candidate = Some(initial_item);
        for attempt in 0..3 {
            let Some(item) = candidate.take() else {
                let _ = self.stop();
                return Ok(None);
            };
            match self.load_uri_checked(&item.uri) {
                Ok(false) => return Ok(None), // Superseded by another load
                Ok(true) => {
                    let (crossfade_ms, user_vol) = {
                        let inner = self.inner.lock_safe();
                        (inner.crossfade_duration_ms, self.volume())
                    };
                    if crossfade_ms > 0 && user_vol > 0.001 {
                        self.play_with_fade_duration(Duration::from_millis(crossfade_ms / 2))?;
                    } else {
                        self.play()?;
                    }
                    info!(
                        "Queue: completed deferred EOS transition to track: {}",
                        item.title
                    );
                    return Ok(Some(item));
                }
                Err(err) => {
                    error!(
                        "{}",
                        domain::redact::redact_urls(&format!(
                            "Failed deferred EOS load attempt {} for {}: {err}",
                            attempt + 1,
                            item.uri
                        ))
                    );
                    // Each attempt is exactly one load. Another load, or another current song,
                    // means the user picked something while this one was resolving: it wins.
                    let own_loads = load_gen_before + attempt as u64 + 1;
                    if self.load_generation.load(Ordering::SeqCst) != own_loads
                        || !self.is_current_queue_item(&item.id)
                    {
                        info!("Queue: deferred EOS transition superseded by a newer selection");
                        return Ok(None);
                    }
                    if attempt == 2 {
                        let _ = self.stop();
                        return Err(err);
                    }
                    candidate = self.queue.lock_safe().next().cloned();
                }
            }
        }
        let _ = self.stop();
        Ok(None)
    }

    /// Loads and plays `uri` again from the start for a deferred repeat (`PlayerEvent::ReplayPending`).
    /// Returns `Ok(false)` when a newer load superseded it while it resolved.
    pub fn finish_replay(&self, uri: &str) -> Result<bool, AudioEngineError> {
        if !self.load_uri_checked(uri)? {
            return Ok(false);
        }
        self.play()?;
        Ok(true)
    }

    fn is_current_queue_item(&self, id: &str) -> bool {
        self.queue
            .lock_safe()
            .current_item()
            .is_some_and(|item| item.id == id)
    }

    /// Marks a track change the user asked for as running until the guard drops: the end-of-track
    /// handler and the gapless handover leave the queue alone meanwhile.
    pub(crate) fn begin_manual_switch(&self) -> ManualSwitchGuard {
        self.manual_switches.fetch_add(1, Ordering::SeqCst);
        ManualSwitchGuard {
            counter: self.manual_switches.clone(),
        }
    }

    /// Sets the callback [`Self::play_next`] runs first, so the host can extend an ended queue
    /// whatever asked for the next track (UI, tray, MPRIS or the control socket).
    /// It runs on the caller's thread, without any engine lock held. Only the first call counts.
    pub fn set_before_next_hook(&self, hook: BeforeNextHook) {
        let _ = self.before_next_hook.set(hook);
    }

    /// [`PlaybackQueue::extend_if_at_end`] under the queue lock.
    pub fn extend_queue_if_at_end(&self, current_id: &str, items: Vec<QueueItem>) -> bool {
        self.queue.lock_safe().extend_if_at_end(current_id, items)
    }

    /// Moves to the next track in the queue according to the loop and shuffle modes,
    /// crossfading into it when crossfade is enabled.
    pub fn play_next(&self) -> Result<Option<QueueItem>, AudioEngineError> {
        if let Some(hook) = self.before_next_hook.get() {
            hook(self);
        }
        let _manual_switch = self.begin_manual_switch();
        let ctx = self.switch_context();
        let (cursor, next_item) = {
            let mut q = self.queue.lock_safe();
            let cursor = q.cursor();
            (cursor, q.next().cloned())
        };

        match next_item {
            Some(item) => {
                self.switch_track(&ctx, &cursor, &item.uri)?;
                Ok(Some(item))
            }
            None => {
                self.fade_out_before_skip(&ctx);
                self.stop()?;
                Ok(None)
            }
        }
    }

    /// Moves to the previous track in the queue (or restarts the current one if it played > 3 s).
    pub fn play_previous(&self) -> Result<Option<QueueItem>, AudioEngineError> {
        if let Some(pos) = self.position() {
            if pos.as_secs() >= 3 {
                self.seek(Duration::from_millis(0))?;
                let q = self.queue.lock_safe();
                return Ok(q.current_item().cloned());
            }
        }

        let _manual_switch = self.begin_manual_switch();
        let ctx = self.switch_context();
        let (cursor, prev_item) = {
            let mut q = self.queue.lock_safe();
            let cursor = q.cursor();
            (cursor, q.previous().cloned())
        };

        match prev_item {
            Some(item) => {
                self.switch_track(&ctx, &cursor, &item.uri)?;
                Ok(Some(item))
            }
            None => Ok(None),
        }
    }

    /// Sets the repeat mode (None, Track, Queue).
    pub fn set_loop_mode(&self, mode: LoopMode) {
        let mut q = self.queue.lock_safe();
        q.set_loop_mode(mode);
    }

    /// Returns the current repeat mode.
    pub fn loop_mode(&self) -> LoopMode {
        let q = self.queue.lock_safe();
        q.loop_mode
    }

    /// Enables or disables shuffle.
    pub fn set_shuffle(&self, enabled: bool) {
        let mut q = self.queue.lock_safe();
        q.set_shuffle(enabled);
    }

    /// Returns the shuffle state.
    pub fn shuffle(&self) -> bool {
        let q = self.queue.lock_safe();
        q.shuffle
    }

    /// Enables or disables "Stop After Current Track" (stop when the current track ends).
    pub fn set_stop_after_current(&self, enabled: bool) {
        self.stop_after_current.store(enabled, Ordering::SeqCst);
    }

    /// Returns the current state of the "Stop After Current Track" flag.
    pub fn stop_after_current(&self) -> bool {
        self.stop_after_current.load(Ordering::SeqCst)
    }

    /// State snapshot needed for a smooth track switch (taken before the queue lock).
    fn switch_context(&self) -> SwitchContext {
        let inner = self.inner.lock_safe();
        SwitchContext {
            crossfade_ms: inner.crossfade_duration_ms,
            fade_level: self.fade_level(),
            is_playing: inner.pipeline.current_state() == gst::State::Playing,
            volume: inner.volume.clone(),
        }
    }

    /// Fades out the playing track on an equal-power curve before switching (cancels earlier fades).
    fn fade_out_before_switch(&self, ctx: &SwitchContext, duration: Duration) {
        if !ctx.is_playing || ctx.fade_level <= 0.001 {
            return;
        }
        let gen = self.fade_generation.fetch_add(1, Ordering::SeqCst) + 1;
        Self::fade_out_equal_power(
            &ctx.volume,
            ctx.fade_level,
            duration,
            &self.fade_generation,
            gen,
        );
    }

    /// Loads `uri` for a track switch that already faded the old song out.
    ///
    /// When the load fails before the old source is torn down (a missing file, a provider that
    /// cannot resolve), the old song is still playing, so the switch is undone: a running fade is
    /// cancelled, the volume comes back, and the queue cursor goes back to `cursor`. Without a
    /// cursor (the queue was replaced, so there is nothing to go back to) playback stops instead.
    /// The error is returned either way.
    fn load_for_switch(
        &self,
        ctx: &SwitchContext,
        cursor: Option<&QueueCursor>,
        uri: &str,
    ) -> Result<bool, AudioEngineError> {
        let err = match self.load_uri_checked(uri) {
            Ok(loaded) => return Ok(loaded),
            Err(err) => err,
        };
        // A fade-out that is still running must not drag the volume back to 0.
        self.fade_generation.fetch_add(1, Ordering::SeqCst);
        match cursor {
            Some(cursor) => {
                ctx.volume.set_property("volume", ctx.fade_level);
                self.queue.lock_safe().restore_cursor(cursor);
            }
            None => {
                let _ = self.stop();
                // `stop` must not leave the output at the level of an interrupted fade.
                ctx.volume.set_property("volume", ctx.fade_level);
            }
        }
        Err(err)
    }

    /// The short fade-out of a skip that cannot overlap the two tracks, when crossfade is on.
    fn fade_out_before_skip(&self, ctx: &SwitchContext) {
        if ctx.crossfade_ms > 0 {
            let fade_out_ms = (ctx.crossfade_ms / 8).clamp(30, 150);
            self.fade_out_before_switch(ctx, Duration::from_millis(fade_out_ms));
        }
    }

    /// Moves to `uri` on Next/Previous: crossfaded if possible. Otherwise the new track is loaded
    /// after a quick fade-out and ramps in over half the crossfade time (or a micro fade-in).
    fn switch_track(
        &self,
        ctx: &SwitchContext,
        cursor: &QueueCursor,
        uri: &str,
    ) -> Result<(), AudioEngineError> {
        if self.crossfade_into(uri) == Crossfade::Started {
            return Ok(());
        }
        self.fade_out_before_skip(ctx);
        if !self.load_for_switch(ctx, Some(cursor), uri)? {
            return Ok(());
        }
        if ctx.crossfade_ms > 0 && ctx.fade_level > 0.001 {
            self.play_with_fade_duration(Duration::from_millis(ctx.crossfade_ms / 2))
        } else {
            self.play_with_fade(true)
        }
    }
}

/// A requested start position kept inside `item`, or `None` when playback starts from the beginning.
fn clamp_start(item: &QueueItem, start_position: Option<Duration>) -> Option<Duration> {
    let requested = start_position?;
    let clamped = domain::bookmark::clamp_resume_position_ms(
        u64::try_from(requested.as_millis()).unwrap_or(u64::MAX),
        item.duration_ms,
    );
    (clamped > 0).then(|| Duration::from_millis(clamped))
}

/// Duration of the short fade on a direct track switch (avoids DAC clicks).
const ANTI_POP_FADE: Duration = Duration::from_millis(20);

/// Engine state needed for a smooth track switch.
struct SwitchContext {
    crossfade_ms: u64,
    /// The volume element's level with no fade running.
    fade_level: f64,
    is_playing: bool,
    volume: gst::Element,
}
