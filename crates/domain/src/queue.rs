//! Playback queue domain, with the repeat and shuffle modes.
//!
//! Per ADR 0008 and AGENTS.md:
//! pure, fully testable domain logic with no dependency on Tauri or GStreamer.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;

/// Player repeat mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub enum LoopMode {
    #[default]
    None,
    Track,
    Queue,
}

impl LoopMode {
    /// Stable lowercase name used when persisting the mode (play events).
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Track => "track",
            Self::Queue => "queue",
        }
    }
}

/// A playback queue item.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct QueueItem {
    pub id: String,
    pub track_id: Option<i64>,
    pub uri: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: u64,
}

/// Bulk cleanup operations on the playback queue.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum QueueCleanupAction {
    RemovePlayed,
    ClearUpcoming,
    Deduplicate,
    ShuffleUpcoming,
}

/// Where playback sits in a queue, without the items: enough to put the cursor back when a track
/// switch fails before anything new plays.
#[derive(Debug, Clone, PartialEq)]
pub struct QueueCursor {
    current_index: Option<usize>,
    shuffle_cursor: usize,
    active_stream: Option<QueueItem>,
    vacated_slot: Option<usize>,
}

/// Compact acknowledgment returned by queue mutation commands to avoid cloning the full queue.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct QueueMutationAck {
    pub items_revision: u64,
    pub current_index: Option<usize>,
    pub shuffle_cursor: usize,
    pub item_count: usize,
}

/// Playback queue with repeat and shuffle support.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct PlaybackQueue {
    pub items: Vec<QueueItem>,
    pub current_index: Option<usize>,
    pub loop_mode: LoopMode,
    pub shuffle: bool,
    pub shuffle_order: Vec<usize>,
    pub shuffle_cursor: usize,
    #[serde(default)]
    pub active_stream: Option<QueueItem>,
    /// Monotonically incremented whenever `items` (content or order) changes.
    #[serde(default)]
    pub items_revision: u64,
    /// Set while the playing track was removed from `items` and keeps playing from `active_stream`.
    ///
    /// It marks where the removed track sat in the play order (`items` order, or `shuffle_order`
    /// while shuffling): the item that took its place is the next one, and the item before the
    /// slot is the previous one. `current_index` is `None` while it is set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vacated_slot: Option<usize>,
    /// Set by [`Self::clear`] ("Clear queue"): the user wants the queue empty, so Autoplay must not
    /// refill it. Any later add or replacement of the queue resets it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub cleared_by_user: bool,
}

impl PlaybackQueue {
    pub fn new() -> Self {
        Self::default()
    }

    #[inline]
    fn bump_items_revision(&mut self) {
        self.items_revision = self.items_revision.wrapping_add(1);
    }

    /// Returns a compact summary of the queue state for incremental UI synchronization.
    pub fn ack(&self) -> QueueMutationAck {
        QueueMutationAck {
            items_revision: self.items_revision,
            current_index: self.current_index,
            shuffle_cursor: self.shuffle_cursor,
            item_count: self.items.len(),
        }
    }

    /// Sets a new list of tracks in the queue and optionally the start index.
    pub fn set_items(&mut self, items: Vec<QueueItem>, start_index: Option<usize>) {
        let count = items.len();
        self.items = items;
        self.vacated_slot = None;
        self.cleared_by_user = false;
        self.current_index = if count == 0 {
            None
        } else {
            start_index.map(|idx| idx.min(count - 1))
        };
        // A queue track is to be played now: a stale stream (e.g. radio)
        // must not shadow it in `current_item()`.
        if self.current_index.is_some() {
            self.active_stream = None;
        }
        self.bump_items_revision();
        self.rebuild_shuffle_order();
    }

    /// Puts `items` back as the queue (undo of a clear or a removal) without changing what plays.
    ///
    /// The song playing now stays current: when a row with its id is among `items`, that row is
    /// current again; otherwise the song plays on beside the queue, like a stream. A shuffled
    /// queue gets a fresh order that starts at the playing row.
    pub fn restore_items(&mut self, items: Vec<QueueItem>) {
        let playing = self.current_item().cloned();
        self.items = items;
        self.vacated_slot = None;
        self.cleared_by_user = false;
        self.current_index = None;
        self.active_stream = None;
        if let Some(playing) = playing {
            match self.items.iter().position(|i| i.id == playing.id) {
                Some(index) => self.current_index = Some(index),
                None => self.active_stream = Some(playing),
            }
        }
        self.bump_items_revision();
        self.rebuild_shuffle_order();
    }

    /// Sets the currently playing track in the queue if it exists there.
    /// A track that is not in the queue is not added automatically: the playback
    /// queue only holds tracks the user added on purpose.
    pub fn set_active_item(&mut self, item: QueueItem) {
        // The removed playing track is activated again: it stays outside the queue rows, even
        // when another row holds the same song.
        if self.vacated_slot.is_some()
            && self.active_stream.as_ref().is_some_and(|a| a.id == item.id)
        {
            self.active_stream = Some(item);
            return;
        }
        let matches = |i: &QueueItem| {
            i.id == item.id
                || i.uri == item.uri
                || (i.track_id.is_some() && item.track_id.is_some() && i.track_id == item.track_id)
        };
        let matched_pos = self
            .current_index
            .filter(|&idx| self.items.get(idx).is_some_and(matches))
            .or_else(|| self.items.iter().position(|i| i.id == item.id))
            .or_else(|| self.items.iter().position(matches));

        if let Some(pos) = matched_pos {
            // Keep the UI entry's `id` stable, refresh its metadata from the new item, and
            // align the shuffle cursor so the next track does not skip past this one.
            let existing_id = self.items[pos].id.clone();
            self.items[pos] = QueueItem {
                id: existing_id,
                ..item
            };
            self.current_index = Some(pos);
            self.active_stream = None;
            self.bump_items_revision();
            self.vacated_slot = None;
            if let Some(cursor) = self.shuffle_order.iter().position(|&i| i == pos) {
                self.shuffle_cursor = cursor;
            }
        } else {
            // The removed playing track is activated again (e.g. after a session restore): the
            // queue still continues from the place it left.
            let same_track = self
                .active_stream
                .as_ref()
                .is_none_or(|a| a.id == item.id || a.uri == item.uri);
            if !(self.vacated_slot.is_some() && same_track) {
                self.vacated_slot = None;
            }
            self.current_index = None;
            self.active_stream = Some(item);
        }
    }

    /// Restores the place a removed playing track left in the queue (see [`Self::vacated_slot`]).
    ///
    /// Only meaningful while no queue row is current. A shuffled queue is reshuffled on restore,
    /// so it resumes from the start of the new order.
    pub fn restore_vacated_slot(&mut self, slot: Option<usize>) {
        if self.current_index.is_some() || self.items.is_empty() {
            return;
        }
        self.vacated_slot = slot.map(|s| {
            if self.shuffle {
                0
            } else {
                s.min(self.items.len())
            }
        });
        self.align_shuffle_cursor();
    }

    /// Selects a specific queue index and aligns the shuffle cursor without disturbing order.
    pub fn select_index(&mut self, index: usize) -> Option<&QueueItem> {
        if index >= self.items.len() {
            return None;
        }
        self.enter_item(index)
    }

    /// Makes `index` the playing queue row and aligns the shuffle cursor with it.
    fn enter_item(&mut self, index: usize) -> Option<&QueueItem> {
        self.current_index = Some(index);
        self.vacated_slot = None;
        self.active_stream = None;
        if self.shuffle && !self.shuffle_order.is_empty() {
            if let Some(pos) = self.shuffle_order.iter().position(|&x| x == index) {
                self.shuffle_cursor = pos;
            }
        }
        self.current_item()
    }

    /// Updates missing or richer metadata (title, artist, album, duration) on all queue entries
    /// matching `uri`, bumping `items_revision` if any field changed.
    pub fn update_item_metadata_by_uri(
        &mut self,
        uri: &str,
        title: Option<&str>,
        artist: Option<&str>,
        album: Option<&str>,
        duration_ms: Option<u64>,
    ) -> bool {
        let mut changed = false;
        let apply = |item: &mut QueueItem, dirty: &mut bool| {
            if let Some(t) = title.map(str::trim).filter(|s| !s.is_empty()) {
                if item.title.trim().is_empty() || item.title != t {
                    item.title = t.to_string();
                    *dirty = true;
                }
            }
            if let Some(a) = artist.map(str::trim).filter(|s| !s.is_empty()) {
                if item.artist.trim().is_empty()
                    || matches!(
                        item.artist.as_str(),
                        "YouTube Music" | "Navidrome" | "Jellyfin" | "Unknown Artist"
                    )
                {
                    item.artist = a.to_string();
                    *dirty = true;
                }
            }
            if let Some(alb) = album.map(str::trim).filter(|s| !s.is_empty()) {
                if item
                    .album
                    .as_deref()
                    .map(str::trim)
                    .is_none_or(str::is_empty)
                {
                    item.album = Some(alb.to_string());
                    *dirty = true;
                }
            }
            if let Some(ms) = duration_ms.filter(|&d| d > 0) {
                if item.duration_ms == 0 {
                    item.duration_ms = ms;
                    *dirty = true;
                }
            }
        };

        for item in &mut self.items {
            if item.uri == uri {
                apply(item, &mut changed);
            }
        }
        if let Some(ref mut active) = self.active_stream {
            if active.uri == uri {
                apply(active, &mut changed);
            }
        }
        if changed {
            self.bump_items_revision();
        }
        changed
    }

    /// Appends a track to the end of the queue.
    pub fn add_item(&mut self, item: QueueItem) {
        let inserted_idx = self.items.len();
        self.cleared_by_user = false;
        self.items.push(item);
        if self.current_index.is_none() && self.vacated_slot.is_none() {
            self.current_index = Some(0);
        }
        self.bump_items_revision();
        self.insert_into_shuffle_order(inserted_idx, false);
    }

    /// Appends multiple tracks to the end of the queue and rebuilds the shuffle order once.
    pub fn extend(&mut self, items: impl IntoIterator<Item = QueueItem>) {
        let prev_len = self.items.len();
        self.items.extend(items);
        if self.items.len() == prev_len {
            return;
        }
        self.cleared_by_user = false;
        if self.current_index.is_none() && self.vacated_slot.is_none() {
            self.current_index = Some(0);
        }
        self.bump_items_revision();
        self.rebuild_shuffle_order();
    }

    /// Appends `items` at the end; while shuffling they are spread over what is still to play.
    fn append_all(&mut self, items: Vec<QueueItem>) {
        let prev_len = self.items.len();
        self.cleared_by_user = false;
        self.items.extend(items);
        if self.current_index.is_none() && self.vacated_slot.is_none() {
            self.current_index = Some(0);
        }
        self.bump_items_revision();
        self.append_to_shuffle_order(prev_len);
    }

    /// Appends `items` without disturbing existing entries or prior shuffle history,
    /// then selects `offset` inside the newly appended slice.
    pub fn append_and_select(
        &mut self,
        items: Vec<QueueItem>,
        offset: usize,
    ) -> Option<&QueueItem> {
        if items.is_empty() {
            return None;
        }
        let prev_len = self.items.len();
        let added = items.len();
        self.append_all(items);
        let target = prev_len + offset.min(added - 1);
        self.select_index(target)
    }

    /// Inserts a track right after the one playing now ("Play next").
    pub fn add_next(&mut self, item: QueueItem) {
        match self.current_index {
            Some(idx) => {
                let insert_pos = idx + 1;
                self.items.insert(insert_pos, item);
                self.bump_items_revision();
                self.insert_into_shuffle_order(insert_pos, true);
            }
            None => match self.vacated_slot {
                // The removed playing track left a gap: "play next" fills it.
                Some(slot) => {
                    self.cleared_by_user = false;
                    let insert_pos = if self.shuffle {
                        self.items.len()
                    } else {
                        slot.min(self.items.len())
                    };
                    self.items.insert(insert_pos, item);
                    self.bump_items_revision();
                    self.insert_into_shuffle_order(insert_pos, true);
                }
                None => self.add_item(item),
            },
        }
    }

    /// Removes an item from the queue by its unique ID.
    pub fn remove_item(&mut self, id: &str) -> Option<QueueItem> {
        let pos = self.items.iter().position(|i| i.id == id)?;
        if self.items.len() == 1 {
            self.keep_playing_track();
        }
        // Where the item sat in the play order, before it leaves the queue.
        let order_pos = if self.shuffle {
            self.shuffle_order.iter().position(|&x| x == pos)
        } else {
            Some(pos)
        };
        let removed = self.items.remove(pos);

        if self.items.is_empty() {
            self.current_index = None;
            self.vacated_slot = None;
        } else if let Some(cur) = self.current_index {
            if cur == pos {
                // The track keeps playing; the queue continues around the place it left.
                self.active_stream = Some(removed.clone());
                self.current_index = None;
                self.vacated_slot = Some(order_pos.unwrap_or(pos));
            } else if cur > pos {
                self.current_index = Some(cur - 1);
            }
        } else if let Some(slot) = self.vacated_slot {
            if !self.shuffle && pos < slot {
                self.vacated_slot = Some(slot - 1);
            }
        }

        self.bump_items_revision();
        self.remove_from_shuffle_order(pos);
        Some(removed)
    }

    /// Removes multiple items by their unique IDs in a single O(N) pass.
    pub fn remove_items(&mut self, ids: &HashSet<String>) -> usize {
        if ids.is_empty() || self.items.is_empty() {
            return 0;
        }
        let old_len = self.items.len();
        let all_removed = self.items.iter().all(|i| ids.contains(&i.id));
        if all_removed {
            self.keep_playing_track();
        }
        let mut old_to_new: Vec<Option<usize>> = Vec::with_capacity(old_len);
        let mut kept: Vec<QueueItem> = Vec::with_capacity(old_len);
        let mut playing_removed: Option<QueueItem> = None;

        for (old_idx, item) in self.items.drain(..).enumerate() {
            if ids.contains(&item.id) {
                if Some(old_idx) == self.current_index {
                    playing_removed = Some(item);
                }
                old_to_new.push(None);
            } else {
                let new_idx = kept.len();
                kept.push(item);
                old_to_new.push(Some(new_idx));
            }
        }

        let removed = old_len - kept.len();
        self.items = kept;
        if removed == 0 {
            return 0;
        }

        // Entries of the play order that survive, before position `order_pos`.
        let kept_before = |order_pos: usize| -> usize {
            let order_pos = order_pos.min(old_len);
            if self.shuffle && self.shuffle_order.len() == old_len {
                self.shuffle_order[..order_pos]
                    .iter()
                    .filter(|&&old_idx| old_to_new.get(old_idx).copied().flatten().is_some())
                    .count()
            } else {
                old_to_new[..order_pos]
                    .iter()
                    .filter(|mapped| mapped.is_some())
                    .count()
            }
        };
        let old_order_pos = |old_idx: usize| -> usize {
            if self.shuffle && self.shuffle_order.len() == old_len {
                self.shuffle_order
                    .iter()
                    .position(|&x| x == old_idx)
                    .unwrap_or(old_idx)
            } else {
                old_idx
            }
        };

        if self.items.is_empty() {
            self.current_index = None;
            self.vacated_slot = None;
        } else if let Some(playing) = playing_removed {
            // The track keeps playing; the queue continues around the place it left.
            let old_cur = self.current_index.unwrap_or(0);
            self.vacated_slot = Some(kept_before(old_order_pos(old_cur)));
            self.active_stream = Some(playing);
            self.current_index = None;
        } else if let Some(old_cur) = self.current_index {
            self.current_index = old_to_new.get(old_cur).copied().flatten();
        } else if let Some(slot) = self.vacated_slot {
            self.vacated_slot = Some(kept_before(slot));
        }

        if self.shuffle {
            if self.shuffle_order.len() == old_len {
                self.shuffle_order = self
                    .shuffle_order
                    .iter()
                    .filter_map(|&old_idx| old_to_new.get(old_idx).copied().flatten())
                    .collect();
                self.align_shuffle_cursor();
            } else {
                self.rebuild_shuffle_order();
            }
        } else {
            self.shuffle_order.clear();
            self.shuffle_cursor = 0;
        }

        self.bump_items_revision();
        removed
    }

    /// Reorders the queue items (moves from from_idx to to_idx).
    pub fn move_item(&mut self, from_idx: usize, to_idx: usize) -> bool {
        if from_idx >= self.items.len() || to_idx >= self.items.len() {
            return false;
        }
        if from_idx == to_idx {
            return true;
        }
        let item = self.items.remove(from_idx);
        self.items.insert(to_idx, item);

        if let Some(cur) = self.current_index {
            if cur == from_idx {
                self.current_index = Some(to_idx);
            } else if from_idx < cur && to_idx >= cur {
                self.current_index = Some(cur - 1);
            } else if from_idx > cur && to_idx <= cur {
                self.current_index = Some(cur + 1);
            }
        } else if let Some(slot) = self.vacated_slot.filter(|_| !self.shuffle) {
            // The slot stays between the same two neighbours.
            let mut moved_slot = slot;
            if from_idx < moved_slot {
                moved_slot -= 1;
            }
            if to_idx < moved_slot {
                moved_slot += 1;
            }
            self.vacated_slot = Some(moved_slot);
        }

        self.bump_items_revision();
        self.move_in_shuffle_order(from_idx, to_idx);
        true
    }

    /// Moves a set of indices as a contiguous block (preserving relative order) to `insert_slot` (`0..=len`).
    pub fn move_items(&mut self, from_indices: &[usize], insert_slot: usize) -> bool {
        let len = self.items.len();
        let Some(old_to_new) = partition_and_move(&mut self.items, from_indices, insert_slot)
        else {
            return false;
        };

        if let Some(cur) = self.current_index {
            self.current_index = Some(old_to_new[cur]);
        } else if let Some(slot) = self.vacated_slot.filter(|_| !self.shuffle) {
            self.vacated_slot = Some(slot_after_move(&old_to_new, slot));
        }

        if self.shuffle {
            if self.shuffle_order.len() == len {
                for entry in &mut self.shuffle_order {
                    if let Some(&mapped) = old_to_new.get(*entry) {
                        *entry = mapped;
                    }
                }
                self.align_shuffle_cursor();
            } else {
                self.rebuild_shuffle_order();
            }
        } else {
            self.shuffle_order.clear();
            self.shuffle_cursor = 0;
        }

        self.bump_items_revision();
        true
    }

    /// Reorders positions inside `shuffle_order` while keeping underlying `items` untouched.
    pub fn move_shuffle_items(&mut self, from_positions: &[usize], insert_slot: usize) -> bool {
        if !self.shuffle || self.shuffle_order.len() != self.items.len() {
            return false;
        }
        let Some(old_to_new) =
            partition_and_move(&mut self.shuffle_order, from_positions, insert_slot)
        else {
            return false;
        };
        if let Some(slot) = self.vacated_slot {
            self.vacated_slot = Some(slot_after_move(&old_to_new, slot));
        }
        self.align_shuffle_cursor();
        self.bump_items_revision();
        true
    }

    /// Runs a bulk cleanup operation on the queue, returning the count of affected tracks.
    pub fn cleanup(&mut self, action: QueueCleanupAction) -> usize {
        match action {
            QueueCleanupAction::RemovePlayed => {
                if let Some(slot) = self.vacated_slot {
                    // The removed playing track left a gap: everything before it was played.
                    if self.shuffle || slot == 0 || slot > self.items.len() {
                        return 0;
                    }
                    self.items.drain(0..slot);
                    self.vacated_slot = Some(0);
                    self.bump_items_revision();
                    self.rebuild_shuffle_order();
                    return slot;
                }
                let Some(cur) = self.current_index else {
                    return 0;
                };
                if cur == 0 || cur >= self.items.len() {
                    return 0;
                }
                self.items.drain(0..cur);
                self.current_index = Some(0);
                self.bump_items_revision();
                self.rebuild_shuffle_order();
                cur
            }
            QueueCleanupAction::ClearUpcoming => {
                let keep = match self.current_index {
                    Some(cur) if cur + 1 < self.items.len() => cur + 1,
                    Some(_) => return 0,
                    None if self.vacated_slot.is_some() => {
                        // Only a sequential gap has an upcoming part in `items` order.
                        let slot = self.vacated_slot.unwrap_or(0);
                        if self.shuffle || slot >= self.items.len() {
                            return 0;
                        }
                        slot
                    }
                    None => {
                        let count = self.items.len();
                        if count == 0 {
                            return 0;
                        }
                        self.clear();
                        return count;
                    }
                };
                let removed = self.items.len() - keep;
                self.items.truncate(keep);
                self.bump_items_revision();
                self.rebuild_shuffle_order();
                removed
            }
            QueueCleanupAction::Deduplicate => {
                if self.items.len() <= 1 {
                    return 0;
                }
                let mut seen = HashSet::with_capacity(self.items.len());
                let mut remove_ids: HashSet<String> = HashSet::new();

                // Reserve the currently playing track's key so duplicates earlier in the queue
                // are dropped instead of removing the active item.
                let playing = self
                    .current_index
                    .and_then(|idx| self.items.get(idx))
                    .or(self.vacated_slot.and(self.active_stream.as_ref()));
                seen.extend(playing.map(dedupe_key));

                for (idx, item) in self.items.iter().enumerate() {
                    if Some(idx) == self.current_index {
                        continue;
                    }
                    let key = dedupe_key(item);
                    if !seen.insert(key) {
                        remove_ids.insert(item.id.clone());
                    }
                }
                self.remove_items(&remove_ids)
            }
            QueueCleanupAction::ShuffleUpcoming => {
                let start = match self.current_index {
                    Some(cur) if cur + 1 < self.items.len() => cur + 1,
                    Some(_) => return 0,
                    None => match self.vacated_slot {
                        // Only a sequential gap has an upcoming part in `items` order.
                        Some(_) if self.shuffle => return 0,
                        Some(slot) => slot,
                        None => 0,
                    },
                };
                if start >= self.items.len() {
                    return 0;
                }
                let slice = &mut self.items[start..];
                if slice.len() <= 1 {
                    return 0;
                }
                let mut rng = SplitMix64::new(fresh_shuffle_seed());
                for i in (1..slice.len()).rev() {
                    let j = (rng.next_u64() % (i as u64 + 1)) as usize;
                    slice.swap(i, j);
                }
                let count = slice.len();
                self.bump_items_revision();
                self.rebuild_shuffle_order();
                count
            }
        }
    }

    /// Emptying the queue does not stop the audio, so the current track stays known as a
    /// stream outside the queue (and Autoplay can continue from it).
    fn keep_playing_track(&mut self) {
        if let Some(item) = self.current_index.and_then(|i| self.items.get(i)) {
            self.active_stream = Some(item.clone());
        }
    }

    /// Captures the playback cursor (not the items) so a failed track switch can undo it.
    pub fn cursor(&self) -> QueueCursor {
        QueueCursor {
            current_index: self.current_index,
            shuffle_cursor: self.shuffle_cursor,
            active_stream: self.active_stream.clone(),
            vacated_slot: self.vacated_slot,
        }
    }

    /// Puts the playback cursor back. Returns `false` (and changes nothing) when the queue has
    /// shrunk since, so the captured position no longer points into it.
    pub fn restore_cursor(&mut self, cursor: &QueueCursor) -> bool {
        let len = self.items.len();
        let in_range = cursor.current_index.is_none_or(|i| i < len)
            && cursor.vacated_slot.is_none_or(|slot| slot <= len);
        if !in_range {
            return false;
        }
        self.current_index = cursor.current_index;
        self.shuffle_cursor = cursor
            .shuffle_cursor
            .min(self.shuffle_order.len().saturating_sub(1));
        self.active_stream = cursor.active_stream.clone();
        self.vacated_slot = cursor.vacated_slot;
        true
    }

    /// Clears the whole playback queue.
    pub fn clear(&mut self) {
        self.cleared_by_user = true;
        if self.items.is_empty() && self.current_index.is_none() {
            return;
        }
        self.keep_playing_track();
        self.items.clear();
        self.current_index = None;
        self.vacated_slot = None;
        self.shuffle_order.clear();
        self.shuffle_cursor = 0;
        self.bump_items_revision();
    }

    /// Returns the queue item playing now.
    pub fn current_item(&self) -> Option<&QueueItem> {
        self.current_index
            .and_then(|idx| self.items.get(idx))
            .or(self.active_stream.as_ref())
    }

    /// Whether the current track is the last one that will play: [`Self::next`] would return `None`.
    ///
    /// A track playing over an empty queue is the last one too. Always `false` with a repeat
    /// mode, or for a stream beside a queue that has tracks.
    pub fn is_at_end(&self) -> bool {
        if self.loop_mode != LoopMode::None {
            return false;
        }
        if self.items.is_empty() {
            return self.active_stream.is_some();
        }
        if self.vacated_slot.is_some() {
            return self.next_from_vacated_slot().is_none();
        }
        let Some(index) = self.current_index else {
            return false;
        };
        if self.shuffle && !self.shuffle_order.is_empty() {
            return self.shuffle_cursor + 1 >= self.shuffle_order.len();
        }
        index + 1 >= self.items.len()
    }

    /// Library ids of up to `limit` tracks in play order, ending with the current one.
    pub fn recent_track_ids(&self, limit: usize) -> Vec<i64> {
        if self.items.is_empty() {
            let playing = self.active_stream.as_ref().and_then(|item| item.track_id);
            return playing.into_iter().take(limit).collect();
        }
        if let Some(slot) = self.vacated_slot {
            let mut ids: Vec<i64> = (0..slot)
                .filter_map(|pos| self.item_at_order(pos))
                .filter_map(|idx| self.items.get(idx).and_then(|item| item.track_id))
                .collect();
            ids.extend(self.active_stream.as_ref().and_then(|item| item.track_id));
            let skip = ids.len().saturating_sub(limit);
            return ids.split_off(skip);
        }
        let Some(index) = self.current_index else {
            return Vec::new();
        };
        let played: Vec<usize> = if self.shuffle && !self.shuffle_order.is_empty() {
            self.shuffle_order
                .iter()
                .take(self.shuffle_cursor + 1)
                .copied()
                .collect()
        } else {
            (0..=index).collect()
        };
        let mut ids: Vec<i64> = played
            .iter()
            .rev()
            .filter_map(|&i| self.items.get(i).and_then(|item| item.track_id))
            .take(limit)
            .collect();
        ids.reverse();
        ids
    }

    /// Whether Autoplay may extend the queue: the last track plays and the user has not cleared the queue.
    pub fn wants_autoplay(&self) -> bool {
        !self.cleared_by_user && self.is_at_end()
    }

    /// Appends `items` only while `current_id` is still the last track that will play, so a
    /// batch picked in the background never lands in a queue the user has since changed (or cleared).
    pub fn extend_if_at_end(&mut self, current_id: &str, items: Vec<QueueItem>) -> bool {
        if self.cleared_by_user {
            return false;
        }
        let still_current = self.current_item().is_some_and(|i| i.id == current_id);
        if items.is_empty() || !still_current || !self.is_at_end() {
            return false;
        }
        // The track playing over an emptied queue goes back in, ahead of what follows it.
        if self.items.is_empty() {
            if let Some(playing) = self.active_stream.take() {
                self.add_item(playing);
            }
        }
        // Not `extend`, which would reshuffle the already played tracks back into the queue.
        self.append_all(items);
        true
    }

    /// Returns up to `count` upcoming distinct tracks in play order without mutating the queue.
    pub fn peek_upcoming(&self, count: usize) -> Vec<&QueueItem> {
        if count == 0 || self.items.is_empty() {
            return Vec::new();
        }
        if self.loop_mode == LoopMode::Track && self.is_playing_something() {
            return self.current_item().into_iter().collect();
        }

        let mut out = Vec::with_capacity(count);
        if let Some(slot) = self.vacated_slot {
            let len = self.order_len();
            for offset in 0..count {
                let target_pos = slot + offset;
                let idx_opt = if target_pos < len {
                    self.item_at_order(target_pos)
                } else if self.loop_mode == LoopMode::Queue {
                    self.item_at_order(target_pos % len)
                } else {
                    None
                };
                if let Some(item) = idx_opt.and_then(|idx| self.items.get(idx)) {
                    if !out
                        .iter()
                        .any(|existing: &&QueueItem| existing.id == item.id)
                    {
                        out.push(item);
                    }
                }
            }
            return out;
        }
        if self.shuffle && !self.shuffle_order.is_empty() {
            let len = self.shuffle_order.len();
            for offset in 1..=count {
                let target_pos = self.shuffle_cursor + offset;
                let idx_opt = if target_pos < len {
                    Some(self.shuffle_order[target_pos])
                } else if self.loop_mode == LoopMode::Queue {
                    Some(self.shuffle_order[target_pos % len])
                } else {
                    None
                };
                if let Some(item) = idx_opt.and_then(|idx| self.items.get(idx)) {
                    if !out
                        .iter()
                        .any(|existing: &&QueueItem| existing.id == item.id)
                    {
                        out.push(item);
                    }
                }
            }
            return out;
        }

        let len = self.items.len();
        for offset in 1..=count {
            let target_idx = match self.current_index {
                Some(idx) => {
                    let pos = idx + offset;
                    if pos < len {
                        Some(pos)
                    } else if self.loop_mode == LoopMode::Queue {
                        Some(pos % len)
                    } else {
                        None
                    }
                }
                None => (offset - 1 < len).then_some(offset - 1),
            };
            if let Some(item) = target_idx.and_then(|idx| self.items.get(idx)) {
                if !out
                    .iter()
                    .any(|existing: &&QueueItem| existing.id == item.id)
                {
                    out.push(item);
                }
            }
        }
        out
    }

    /// Returns the next track that [`Self::next`] would select without mutating the queue.
    pub fn peek_next(&self) -> Option<&QueueItem> {
        if self.items.is_empty() {
            return None;
        }
        if self.loop_mode == LoopMode::Track && self.is_playing_something() {
            return self.current_item();
        }
        if self.vacated_slot.is_some() {
            return self
                .next_from_vacated_slot()
                .and_then(|idx| self.items.get(idx));
        }
        if self.shuffle && !self.shuffle_order.is_empty() {
            return if self.shuffle_cursor + 1 < self.shuffle_order.len() {
                self.items.get(self.shuffle_order[self.shuffle_cursor + 1])
            } else if self.loop_mode == LoopMode::Queue {
                self.shuffle_order
                    .first()
                    .and_then(|&idx| self.items.get(idx))
            } else {
                None
            };
        }
        match self.current_index {
            Some(idx) => {
                if idx + 1 < self.items.len() {
                    self.items.get(idx + 1)
                } else if self.loop_mode == LoopMode::Queue {
                    self.items.first()
                } else {
                    None
                }
            }
            None => self.items.first(),
        }
    }

    /// Moves to the next track in the queue according to the loop and shuffle modes.
    #[allow(clippy::should_implement_trait)]
    pub fn next(&mut self) -> Option<&QueueItem> {
        if self.items.is_empty() {
            return None;
        }

        if self.loop_mode == LoopMode::Track && self.is_playing_something() {
            return self.current_item();
        }

        if self.vacated_slot.is_some() {
            let idx = self.next_from_vacated_slot()?;
            return self.enter_item(idx);
        }

        if self.shuffle && !self.shuffle_order.is_empty() {
            return if self.shuffle_cursor + 1 < self.shuffle_order.len() {
                self.shuffle_cursor += 1;
                self.current_index = Some(self.shuffle_order[self.shuffle_cursor]);
                self.active_stream = None;
                self.current_item()
            } else if self.loop_mode == LoopMode::Queue {
                self.shuffle_cursor = 0;
                self.current_index = Some(self.shuffle_order[0]);
                self.active_stream = None;
                self.current_item()
            } else {
                None
            };
        }

        // Sequential mode
        match self.current_index {
            Some(idx) => {
                if idx + 1 < self.items.len() {
                    self.current_index = Some(idx + 1);
                    self.active_stream = None;
                    self.current_item()
                } else if self.loop_mode == LoopMode::Queue {
                    self.current_index = Some(0);
                    self.active_stream = None;
                    self.current_item()
                } else {
                    None
                }
            }
            None => {
                self.current_index = Some(0);
                self.active_stream = None;
                self.current_item()
            }
        }
    }

    /// Moves to the previous track in the queue.
    pub fn previous(&mut self) -> Option<&QueueItem> {
        if self.items.is_empty() {
            return None;
        }

        if self.loop_mode == LoopMode::Track && self.is_playing_something() {
            return self.current_item();
        }

        if self.vacated_slot.is_some() {
            return match self.previous_from_vacated_slot() {
                Some(idx) => self.enter_item(idx),
                None => self.current_item(),
            };
        }

        if self.shuffle && !self.shuffle_order.is_empty() {
            return if self.shuffle_cursor > 0 {
                self.shuffle_cursor -= 1;
                self.current_index = Some(self.shuffle_order[self.shuffle_cursor]);
                self.active_stream = None;
                self.current_item()
            } else if self.loop_mode == LoopMode::Queue {
                self.shuffle_cursor = self.shuffle_order.len() - 1;
                self.current_index = Some(self.shuffle_order[self.shuffle_cursor]);
                self.active_stream = None;
                self.current_item()
            } else {
                self.current_item()
            };
        }

        match self.current_index {
            Some(idx) => {
                if idx > 0 {
                    self.current_index = Some(idx - 1);
                    self.active_stream = None;
                    self.current_item()
                } else if self.loop_mode == LoopMode::Queue {
                    self.current_index = Some(self.items.len() - 1);
                    self.active_stream = None;
                    self.current_item()
                } else {
                    self.current_item()
                }
            }
            None => {
                self.current_index = Some(0);
                self.active_stream = None;
                self.current_item()
            }
        }
    }

    /// Sets the repeat mode (None, Track, Queue).
    pub fn set_loop_mode(&mut self, mode: LoopMode) {
        self.loop_mode = mode;
    }

    /// Turns shuffle mode on or off.
    pub fn set_shuffle(&mut self, enabled: bool) {
        self.shuffle = enabled;
        self.rebuild_shuffle_order();
    }

    fn align_shuffle_cursor(&mut self) {
        if let Some(slot) = self.vacated_slot {
            // No row is current: the cursor sits on the last entry before the slot.
            self.shuffle_cursor = slot
                .saturating_sub(1)
                .min(self.shuffle_order.len().saturating_sub(1));
            return;
        }
        if let Some(cur) = self.current_index {
            if let Some(pos) = self.shuffle_order.iter().position(|&x| x == cur) {
                self.shuffle_cursor = pos;
                return;
            }
        }
        self.shuffle_cursor = 0;
    }

    /// A queue row plays, or a removed one still does (see [`Self::vacated_slot`]).
    fn is_playing_something(&self) -> bool {
        self.current_index.is_some() || self.vacated_slot.is_some()
    }

    /// Length of the play order: `shuffle_order` while shuffling, else `items`.
    fn order_len(&self) -> usize {
        if self.shuffle && !self.shuffle_order.is_empty() {
            self.shuffle_order.len()
        } else {
            self.items.len()
        }
    }

    /// The item index at `pos` of the play order.
    fn item_at_order(&self, pos: usize) -> Option<usize> {
        if self.shuffle && !self.shuffle_order.is_empty() {
            self.shuffle_order.get(pos).copied()
        } else {
            (pos < self.items.len()).then_some(pos)
        }
    }

    /// The item that plays after the vacated slot, wrapping with the repeat-queue mode.
    fn next_from_vacated_slot(&self) -> Option<usize> {
        let slot = self.vacated_slot?;
        let len = self.order_len();
        if slot < len {
            self.item_at_order(slot)
        } else if self.loop_mode == LoopMode::Queue && len > 0 {
            self.item_at_order(0)
        } else {
            None
        }
    }

    /// The item that plays before the vacated slot, wrapping with the repeat-queue mode.
    fn previous_from_vacated_slot(&self) -> Option<usize> {
        let slot = self.vacated_slot?;
        let len = self.order_len();
        if slot > 0 {
            self.item_at_order((slot - 1).min(len.saturating_sub(1)))
        } else if self.loop_mode == LoopMode::Queue && len > 0 {
            self.item_at_order(len - 1)
        } else {
            None
        }
    }

    fn insert_into_shuffle_order(&mut self, inserted_idx: usize, play_next: bool) {
        if !self.shuffle {
            self.shuffle_order.clear();
            self.shuffle_cursor = 0;
            return;
        }
        if self.shuffle_order.len() + 1 != self.items.len() {
            self.rebuild_shuffle_order();
            return;
        }
        for entry in &mut self.shuffle_order {
            if *entry >= inserted_idx {
                *entry += 1;
            }
        }
        let has_cursor = self.is_playing_something();
        // First position after what plays now (or after the vacated slot).
        let first_after = self
            .vacated_slot
            .unwrap_or(self.shuffle_cursor + 1)
            .min(self.shuffle_order.len());
        if play_next && has_cursor {
            self.shuffle_order.insert(first_after, inserted_idx);
        } else if has_cursor {
            let span = self.shuffle_order.len() - first_after + 1;
            let mut rng = SplitMix64::new(fresh_shuffle_seed());
            let offset = (rng.next_u64() % span as u64) as usize;
            self.shuffle_order
                .insert(first_after + offset, inserted_idx);
        } else {
            self.shuffle_order.push(inserted_idx);
        }
        self.align_shuffle_cursor();
    }

    /// Adds the items from `first_new` on to the play order in one pass. They land at random places
    /// after what plays now; the entries already there keep their order.
    fn append_to_shuffle_order(&mut self, first_new: usize) {
        if !self.shuffle {
            self.shuffle_order.clear();
            self.shuffle_cursor = 0;
            return;
        }
        if first_new == 0 || self.shuffle_order.len() != first_new {
            self.rebuild_shuffle_order();
            return;
        }
        let mut rng = SplitMix64::new(fresh_shuffle_seed());
        let mut added: Vec<usize> = (first_new..self.items.len()).collect();
        rng.shuffle(&mut added);
        let first_after = self
            .vacated_slot
            .unwrap_or(self.shuffle_cursor + 1)
            .min(self.shuffle_order.len());
        let upcoming = self.shuffle_order.split_off(first_after);
        self.shuffle_order.reserve(upcoming.len() + added.len());
        // Drawing from each side in proportion to what it has left makes every mix equally likely.
        let (mut upcoming, mut added) = (upcoming.into_iter(), added.into_iter());
        while added.len() > 0 {
            let left = (upcoming.len() + added.len()) as u64;
            let take_added = rng.next_u64() % left < added.len() as u64;
            let source = if take_added {
                &mut added
            } else {
                &mut upcoming
            };
            self.shuffle_order.extend(source.next());
        }
        self.shuffle_order.extend(upcoming);
        self.align_shuffle_cursor();
    }

    fn remove_from_shuffle_order(&mut self, removed_idx: usize) {
        if !self.shuffle {
            self.shuffle_order.clear();
            self.shuffle_cursor = 0;
            return;
        }
        if self.items.is_empty() {
            self.shuffle_order.clear();
            self.shuffle_cursor = 0;
            return;
        }
        if self.shuffle_order.len() != self.items.len() + 1 {
            self.rebuild_shuffle_order();
            return;
        }
        if let Some(rm_pos) = self.shuffle_order.iter().position(|&x| x == removed_idx) {
            self.shuffle_order.remove(rm_pos);
            if let Some(slot) = self.vacated_slot.filter(|&slot| rm_pos < slot) {
                self.vacated_slot = Some(slot - 1);
            }
        }
        for entry in &mut self.shuffle_order {
            if *entry > removed_idx {
                *entry -= 1;
            }
        }
        self.align_shuffle_cursor();
    }

    fn move_in_shuffle_order(&mut self, from_idx: usize, to_idx: usize) {
        if !self.shuffle {
            self.shuffle_order.clear();
            self.shuffle_cursor = 0;
            return;
        }
        if self.shuffle_order.len() != self.items.len() {
            self.rebuild_shuffle_order();
            return;
        }
        for entry in &mut self.shuffle_order {
            let idx = *entry;
            if idx == from_idx {
                *entry = to_idx;
            } else if from_idx < to_idx && idx > from_idx && idx <= to_idx {
                *entry = idx - 1;
            } else if from_idx > to_idx && idx >= to_idx && idx < from_idx {
                *entry = idx + 1;
            }
        }
        self.align_shuffle_cursor();
    }

    fn rebuild_shuffle_order(&mut self) {
        let count = self.items.len();
        if let Some(slot) = self.vacated_slot {
            // A fresh shuffle has no history: the queue resumes from the start of the new order.
            self.vacated_slot = Some(if self.shuffle { 0 } else { slot.min(count) });
        }
        if !self.shuffle || count == 0 {
            self.shuffle_order.clear();
            self.shuffle_cursor = 0;
            return;
        }

        // The seed changes on every rebuild, so two queues
        // of the same length do not get the same order.
        let mut order: Vec<usize> = (0..count).collect();
        SplitMix64::new(fresh_shuffle_seed()).shuffle(&mut order);

        if let Some(cur) = self.current_index {
            if let Some(pos) = order.iter().position(|&x| x == cur) {
                order.swap(0, pos);
            }
        }

        self.shuffle_order = order;
        self.shuffle_cursor = 0;
    }
}

/// Moves selected elements of `vec` into `insert_slot` (`0..=len`), returning the `old -> new` index map.
fn partition_and_move<T>(
    vec: &mut Vec<T>,
    from_indices: &[usize],
    insert_slot: usize,
) -> Option<Vec<usize>> {
    let len = vec.len();
    if len == 0 || from_indices.is_empty() {
        return None;
    }

    let mut selected = vec![false; len];
    let mut selected_count = 0usize;
    for &idx in from_indices {
        if idx < len && !selected[idx] {
            selected[idx] = true;
            selected_count += 1;
        }
    }
    if selected_count == 0 || selected_count == len {
        return None;
    }

    let clamped_slot = insert_slot.min(len);
    let rest_before = (0..clamped_slot).filter(|&i| !selected[i]).count();

    let mut moving = Vec::with_capacity(selected_count);
    let mut rest = Vec::with_capacity(len - selected_count);
    let mut old_to_new = vec![0usize; len];

    for (old_idx, item) in vec.drain(..).enumerate() {
        if selected[old_idx] {
            let pos_in_moving = moving.len();
            old_to_new[old_idx] = rest_before + pos_in_moving;
            moving.push(item);
        } else {
            let pos_in_rest = rest.len();
            old_to_new[old_idx] = if pos_in_rest < rest_before {
                pos_in_rest
            } else {
                pos_in_rest + selected_count
            };
            rest.push(item);
        }
    }

    let split_tail = rest.split_off(rest_before);
    *vec = Vec::with_capacity(len);
    vec.extend(rest);
    vec.extend(moving);
    vec.extend(split_tail);
    Some(old_to_new)
}

/// Where a slot between two entries lands after a block move: right behind the entry that sat
/// before it.
fn slot_after_move(old_to_new: &[usize], slot: usize) -> usize {
    old_to_new[..slot.min(old_to_new.len())]
        .iter()
        .max()
        .map_or(0, |&last| last + 1)
}

/// What makes two queue rows the same song.
#[derive(PartialEq, Eq, Hash)]
enum DedupeKey<'a> {
    TrackId(i64),
    Uri(&'a str),
}

fn dedupe_key(item: &QueueItem) -> DedupeKey<'_> {
    item.track_id
        .map_or(DedupeKey::Uri(&item.uri), DedupeKey::TrackId)
}

/// Returns a new shuffle seed: the system clock mixed with a call counter
/// (two calls in the same nanosecond still get different seeds).
fn fresh_shuffle_seed() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    nanos
        ^ COUNTER
            .fetch_add(1, Ordering::Relaxed)
            .wrapping_mul(0x9E37_79B9_7F4A_7C15)
}

/// A small, fast pseudo-random generator (SplitMix64), good enough for shuffling the queue.
pub(crate) struct SplitMix64(u64);

impl SplitMix64 {
    pub(crate) fn new(seed: u64) -> Self {
        Self(seed)
    }

    pub(crate) fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Fisher-Yates shuffle.
    pub(crate) fn shuffle<T>(&mut self, values: &mut [T]) {
        for i in (1..values.len()).rev() {
            let j = (self.next_u64() % (i as u64 + 1)) as usize;
            values.swap(i, j);
        }
    }
}
