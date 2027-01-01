//! Playback queue domain, with the repeat and shuffle modes.
//!
//! Per ADR 0008 and AGENTS.md:
//! pure, fully testable domain logic with no dependency on Tauri or GStreamer.

mod cleanup;
mod mutate;
mod navigate;
mod shuffle;

pub(crate) use shuffle::SplitMix64;

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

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

impl QueueItem {
    /// Whether this is an internet radio station. The id alone does not tell: song radio queues
    /// saved by older versions hold library tracks under `radio-` ids too.
    pub fn is_radio_station(&self) -> bool {
        self.track_id.is_none() && self.id.starts_with("radio-")
    }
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
    /// The entry at `shuffle_cursor` has played, although no row is current: a stream or a song
    /// outside the queue was started after it.
    #[serde(skip)]
    pub shuffle_started: bool,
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
            if !same_track {
                self.vacated_slot = None;
            }
            self.shuffle_started |= self.current_index.is_some();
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
        if let Some(pos) = self.shuffle_order.iter().position(|&x| x == index) {
            self.shuffle_cursor = pos;
        }
        self.current_item()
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
        self.shuffle_started = false;
        self.bump_items_revision();
    }

    /// Returns the queue item playing now.
    pub fn current_item(&self) -> Option<&QueueItem> {
        self.current_index
            .and_then(|idx| self.items.get(idx))
            .or(self.active_stream.as_ref())
    }

    /// Sets the repeat mode (None, Track, Queue).
    pub fn set_loop_mode(&mut self, mode: LoopMode) {
        self.loop_mode = mode;
    }
}
