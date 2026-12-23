//! Playback queue: edits and the repeat, shuffle and stop settings.

use super::*;
use domain::queue::{QueueCleanupAction, QueueMutationAck};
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
}
