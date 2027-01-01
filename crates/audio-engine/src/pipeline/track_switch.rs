//! Moving to another track of the queue: by index, next, previous and after the end.

use super::crossfade::Crossfade;
use super::fades::SILENT_LEVEL;
use super::*;
use domain::queue::QueueCursor;
use domain::redact::redact_urls;

/// How many tracks in a row may fail to load at the end of a track before playback stops.
pub(super) const MAX_LOAD_ATTEMPTS: u64 = 3;

/// Duration of the short fade on a direct track switch (avoids DAC clicks).
const ANTI_POP_FADE: Duration = Duration::from_millis(20);

/// A requested start position kept inside `item`, or `None` when playback starts from the beginning.
fn clamp_start(item: &QueueItem, start_position: Option<Duration>) -> Option<Duration> {
    let requested = start_position?;
    let clamped = domain::bookmark::clamp_resume_position_ms(
        u64::try_from(requested.as_millis()).unwrap_or(u64::MAX),
        item.duration_ms,
    );
    (clamped > 0).then(|| Duration::from_millis(clamped))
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
        let item = {
            let mut q = self.queue.lock_safe();
            q.set_items(items, start_index);
            q.current_item().cloned()
        };
        if let Some(item) = &item {
            // The previous queue is gone, so there is no song to go back to: a failed load stops cleanly.
            self.switch_to(item, None, start_position)?;
        }
        Ok(item)
    }

    /// Appends `items` to the queue without clearing prior history/shuffle order and plays `offset`.
    pub fn append_and_play(
        &self,
        items: Vec<QueueItem>,
        offset: usize,
        start_position: Option<Duration>,
    ) -> Result<Option<QueueItem>, AudioEngineError> {
        let _manual_switch = self.begin_manual_switch();
        let (cursor, item) =
            self.move_queue(|queue| queue.append_and_select(items, offset).cloned());
        if let Some(item) = &item {
            self.switch_to(item, Some(&cursor), start_position)?;
        }
        Ok(item)
    }

    /// Plays `item` on its own, without adding it to the queue ("single track" playback).
    /// A queued copy of the same song becomes the current row instead.
    pub fn play_single(&self, item: QueueItem) -> Result<Option<QueueItem>, AudioEngineError> {
        let _manual_switch = self.begin_manual_switch();
        let (cursor, item) = self.move_queue(|queue| {
            queue.set_active_item(item);
            queue.current_item().cloned()
        });
        if let Some(item) = &item {
            self.switch_to(item, Some(&cursor), None)?;
        }
        Ok(item)
    }

    /// Plays the track at `index`, optionally seeking silently to `start_position` before playback.
    pub fn play_index_at(
        &self,
        index: usize,
        start_position: Option<Duration>,
    ) -> Result<Option<QueueItem>, AudioEngineError> {
        let _manual_switch = self.begin_manual_switch();
        let (cursor, item) = self.move_queue(|queue| queue.select_index(index).cloned());
        let Some(item) = item else {
            return Ok(None);
        };
        if self.current_uri().as_ref() != Some(&item.uri) {
            // Quick anti-pop ramp when a queue track is clicked directly:
            // removes DAC clicks without adding latency or freezing the UI.
            self.switch_to(&item, Some(&cursor), start_position)?;
            return Ok(Some(item));
        }
        let start = clamp_start(&item, start_position);
        // Right after a pause the pipeline can still report that it plays.
        if self.is_output_playing() && self.state() != PlaybackState::Paused {
            // Same track and already playing: seek to target position and keep volume nominal
            self.seek(start.unwrap_or_default())?;
            self.set_fade_level(self.fade_level());
        } else {
            self.play_from(start)?;
        }
        Ok(Some(item))
    }

    /// Moves the queue, and returns where it was along with the new current item.
    fn move_queue(
        &self,
        to: impl FnOnce(&mut PlaybackQueue) -> Option<QueueItem>,
    ) -> (QueueCursor, Option<QueueItem>) {
        let mut queue = self.queue.lock_safe();
        let cursor = queue.cursor();
        let item = to(&mut queue);
        (cursor, item)
    }

    /// Replaces the playing track with `item`. See [`Self::load_for_switch`] about `cursor`.
    fn switch_to(
        &self,
        item: &QueueItem,
        cursor: Option<&QueueCursor>,
        start_position: Option<Duration>,
    ) -> Result<(), AudioEngineError> {
        self.fade_out_before_switch(ANTI_POP_FADE);
        if self.load_for_switch(cursor, &item.uri)? {
            self.play_from(clamp_start(item, start_position))?;
        }
        Ok(())
    }

    fn play_from(&self, start: Option<Duration>) -> Result<(), AudioEngineError> {
        if let Some(position) = start {
            self.seek(position)?;
        }
        self.play_with_fade(true)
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
        let mut own_load = self.load_generation.load(Ordering::SeqCst);
        let last_load = own_load + MAX_LOAD_ATTEMPTS;
        let mut item = initial_item;
        loop {
            own_load += 1;
            let err = match self.load_uri_checked(&item.uri) {
                Ok(false) => return Ok(None), // Superseded by another load
                Ok(true) => {
                    self.start_after_move(self.fade_in_after_move())?;
                    info!(
                        "Queue: completed deferred EOS transition to track: {}",
                        item.title
                    );
                    return Ok(Some(item));
                }
                Err(err) => err,
            };
            let message = format!("Failed deferred EOS load of {}: {err}", item.uri);
            error!("{}", redact_urls(&message));
            // Each attempt is exactly one load. Another load, or another current song,
            // means the user picked something while this one was resolving: it wins.
            if self.load_generation.load(Ordering::SeqCst) != own_load
                || !self.is_current_queue_item(&item.id)
            {
                info!("Queue: deferred EOS transition superseded by a newer selection");
                return Ok(None);
            }
            if own_load == last_load {
                let _ = self.stop_unloaded();
                return Err(err);
            }
            let Some(next) = self.queue.lock_safe().next().cloned() else {
                // The queue ran out on a track that failed to load.
                let _ = self.stop_unloaded();
                return Ok(None);
            };
            item = next;
        }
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
        let (cursor, item) = self.move_queue(|queue| queue.next().cloned());
        if let Some(item) = &item {
            self.skip_to(&cursor, &item.uri)?;
        } else {
            self.fade_out_before_skip();
            self.stop()?;
        }
        Ok(item)
    }

    /// Moves to the previous track in the queue (or restarts the current one if it played > 3 s).
    pub fn play_previous(&self) -> Result<Option<QueueItem>, AudioEngineError> {
        if self.position().is_some_and(|pos| pos.as_secs() >= 3) {
            self.seek(Duration::ZERO)?;
            return Ok(self.current_item());
        }

        let _manual_switch = self.begin_manual_switch();
        let (cursor, item) = self.move_queue(|queue| queue.previous().cloned());
        if let Some(item) = &item {
            self.skip_to(&cursor, &item.uri)?;
        }
        Ok(item)
    }

    fn is_output_playing(&self) -> bool {
        self.graph.pipeline.current_state() == gst::State::Playing
    }

    /// Fades out the playing track before switching (cancels earlier fades).
    fn fade_out_before_switch(&self, duration: Duration) {
        if self.is_output_playing() && self.fade_level() > SILENT_LEVEL {
            self.fade_out(duration);
        }
    }

    /// The short fade-out of a skip that cannot overlap the two tracks, when crossfade is on.
    fn fade_out_before_skip(&self) {
        let crossfade_ms = self.crossfade_duration_ms();
        if crossfade_ms > 0 {
            self.fade_out_before_switch(Duration::from_millis((crossfade_ms / 8).clamp(30, 150)));
        }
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
        cursor: Option<&QueueCursor>,
        uri: &str,
    ) -> Result<bool, AudioEngineError> {
        self.load_uri_checked(uri).inspect_err(|_| {
            // A fade-out that is still running must not drag the volume back to 0.
            self.bump_fade_generation();
            if let Some(cursor) = cursor {
                self.queue.lock_safe().restore_cursor(cursor);
            } else {
                let _ = self.stop();
            }
            // Neither case may leave the output at the level of an interrupted fade.
            self.set_fade_level(self.fade_level());
        })
    }

    /// Moves to `uri` on Next/Previous: crossfaded if possible. Otherwise the new track is loaded
    /// after a quick fade-out and ramps in over half the crossfade time (or a micro fade-in).
    fn skip_to(&self, cursor: &QueueCursor, uri: &str) -> Result<(), AudioEngineError> {
        if self.crossfade_into(uri) == Crossfade::Started {
            return Ok(());
        }
        self.fade_out_before_skip();
        if !self.load_for_switch(Some(cursor), uri)? {
            return Ok(());
        }
        let fade_in = self.fade_in_after_move();
        if fade_in.is_zero() {
            self.play_with_fade(true)
        } else {
            self.play_with_fade_duration(fade_in)
        }
    }
}
