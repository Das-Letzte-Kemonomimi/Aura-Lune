//! Moving to another track of the queue: by index, next, previous and after the end.

use super::crossfade::Crossfade;
use super::*;
use domain::queue::QueueCursor;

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

impl AudioEngine {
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
        let (fade_level, is_playing, is_paused, volume, current_uri) = {
            let inner = self.inner.lock_safe();
            (
                self.fade_level(),
                inner.pipeline.current_state() == gst::State::Playing,
                // Right after a pause the pipeline can still report that it plays.
                inner.transport.state == PlaybackState::Paused,
                inner.volume.clone(),
                inner.source.current_uri.clone(),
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
                if is_playing && !is_paused {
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
                let switch_ctx = SwitchContext {
                    crossfade_ms: 0,
                    fade_level,
                    is_playing,
                    volume,
                };
                self.fade_out_before_switch(&switch_ctx, ANTI_POP_FADE);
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
    /// After a pause or stop pressed meanwhile the item is loaded but not started.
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
                // The queue ran out on a track that failed to load.
                let _ = self.stop_unloaded();
                return Ok(None);
            };
            match self.load_uri_checked(&item.uri) {
                Ok(false) => return Ok(None), // Superseded by another load
                Ok(true) => {
                    self.start_after_move(self.fade_in_after_move())?;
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
                        let _ = self.stop_unloaded();
                        return Err(err);
                    }
                    candidate = self.queue.lock_safe().next().cloned();
                }
            }
        }
        let _ = self.stop_unloaded();
        Ok(None)
    }

    /// Loads and plays `uri` again from the start for a deferred repeat (`PlayerEvent::ReplayPending`).
    /// Returns `Ok(false)` when the listener picked something else before it started or while it
    /// resolved, or paused or stopped meanwhile.
    pub fn finish_replay(&self, uri: &str) -> Result<bool, AudioEngineError> {
        // While a picked song fades the old one out or resolves, the address is still the old one.
        if self.is_changing_track() || self.current_uri().as_deref() != Some(uri) {
            return Ok(false);
        }
        if !self.load_uri_checked(uri)? {
            return Ok(false);
        }
        self.start_after_move(Duration::ZERO)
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
        self.holds.lift();
        self.manual_switches.fetch_add(1, Ordering::SeqCst);
        ManualSwitchGuard {
            counter: self.manual_switches.clone(),
        }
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
        if let Some(pos) = self.position()
            && pos.as_secs() >= 3
        {
            self.seek(Duration::from_millis(0))?;
            let q = self.queue.lock_safe();
            return Ok(q.current_item().cloned());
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

    /// State snapshot needed for a smooth track switch (taken before the queue lock).
    fn switch_context(&self) -> SwitchContext {
        let inner = self.inner.lock_safe();
        SwitchContext {
            crossfade_ms: inner.transport.crossfade_duration_ms,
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
        let generation = self.fade_generation.fetch_add(1, Ordering::SeqCst) + 1;
        Self::fade_out_equal_power(
            &ctx.volume,
            ctx.fade_level,
            duration,
            &self.fade_generation,
            generation,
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
