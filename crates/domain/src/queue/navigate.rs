//! What plays next, what played before, and what to look ahead to.
//!
//! Everything here works on positions in the play order: `shuffle_order` while shuffling, else the
//! order of `items`.

use super::*;

impl PlaybackQueue {
    /// Whether the current track is the last one that will play: [`Self::next`] would return `None`.
    ///
    /// A track playing over an empty queue is the last one too. Always `false` with a repeat
    /// mode, or for a stream beside a queue that has tracks.
    pub fn is_at_end(&self) -> bool {
        let is_playing = if self.items.is_empty() {
            self.active_stream.is_some()
        } else {
            self.is_playing_something()
        };
        is_playing && self.loop_mode == LoopMode::None && self.next_index().is_none()
    }

    /// Library ids of up to `limit` tracks in play order, ending with the current one.
    pub fn recent_track_ids(&self, limit: usize) -> Vec<i64> {
        let (played, beside) = if self.current_index.is_some() {
            (self.next_position(), None)
        } else if self.vacated_slot.is_some() || self.items.is_empty() {
            (self.vacated_slot.unwrap_or(0), self.active_stream.as_ref())
        } else {
            return Vec::new();
        };
        let mut ids: Vec<i64> = (0..played)
            .filter_map(|position| self.item_at(position))
            .chain(beside)
            .filter_map(|item| item.track_id)
            .collect();
        ids.split_off(ids.len().saturating_sub(limit))
    }

    /// Whether Autoplay may extend the queue: the last track plays and the user has not cleared the queue.
    pub fn wants_autoplay(&self) -> bool {
        !self.cleared_by_user && self.is_at_end()
    }

    /// Returns up to `count` upcoming distinct tracks in play order without mutating the queue.
    pub fn peek_upcoming(&self, count: usize) -> Vec<&QueueItem> {
        if self.repeats_current() {
            return self.current_item().into_iter().take(count).collect();
        }
        let len = self.order_len();
        let start = self.next_position();
        let mut upcoming: Vec<&QueueItem> = Vec::new();
        for position in start..start + count {
            let position = if position >= len && self.loop_mode == LoopMode::Queue && len > 0 {
                position % len
            } else {
                position
            };
            let Some(item) = self.item_at(position) else {
                break;
            };
            if upcoming.iter().all(|known| known.id != item.id) {
                upcoming.push(item);
            }
        }
        upcoming
    }

    /// Returns the next track that [`Self::next`] would select without mutating the queue.
    pub fn peek_next(&self) -> Option<&QueueItem> {
        if self.repeats_current() {
            return self.current_item();
        }
        self.items.get(self.next_index()?)
    }

    /// Moves to the next track in the queue according to the loop and shuffle modes.
    #[expect(
        clippy::should_implement_trait,
        reason = "a queue is no iterator: it also goes back"
    )]
    pub fn next(&mut self) -> Option<&QueueItem> {
        if self.repeats_current() {
            return self.current_item();
        }
        let index = self.next_index()?;
        self.enter_item(index)
    }

    /// Moves to the previous track in the queue. At the start of it the current one stays.
    pub fn previous(&mut self) -> Option<&QueueItem> {
        if self.items.is_empty() {
            return None;
        }
        if self.repeats_current() {
            return self.current_item();
        }
        let last = self.order_len() - 1;
        let position = match (self.vacated_slot, self.current_index) {
            (Some(slot), _) => slot,
            (None, _) if self.follows_shuffle_order() => self.shuffle_cursor,
            (None, Some(index)) => index,
            (None, None) => return self.enter_item(0),
        };
        let previous = match position.checked_sub(1) {
            Some(before) => before.min(last),
            None if self.loop_mode == LoopMode::Queue => last,
            None => return self.current_item(),
        };
        match self.index_at(previous) {
            Some(index) => self.enter_item(index),
            None => self.current_item(),
        }
    }

    /// A queue row plays, or a removed one still does (see [`Self::vacated_slot`]).
    pub(super) fn is_playing_something(&self) -> bool {
        self.current_index.is_some() || self.vacated_slot.is_some()
    }

    fn repeats_current(&self) -> bool {
        self.loop_mode == LoopMode::Track && self.is_playing_something()
    }

    pub(super) fn follows_shuffle_order(&self) -> bool {
        self.shuffle && !self.shuffle_order.is_empty()
    }

    pub(super) fn order_len(&self) -> usize {
        if self.follows_shuffle_order() {
            self.shuffle_order.len()
        } else {
            self.items.len()
        }
    }

    /// The index in `items` of what sits at `position`.
    pub(super) fn index_at(&self, position: usize) -> Option<usize> {
        if self.follows_shuffle_order() {
            self.shuffle_order.get(position).copied()
        } else {
            (position < self.items.len()).then_some(position)
        }
    }

    fn item_at(&self, position: usize) -> Option<&QueueItem> {
        self.items.get(self.index_at(position)?)
    }

    /// The position after what plays now. It is past the end of the order behind the last track.
    pub(super) fn next_position(&self) -> usize {
        if let Some(slot) = self.vacated_slot {
            return slot;
        }
        if self.follows_shuffle_order() {
            // Beside a stream, the first track of a fresh order has not played yet.
            let has_started =
                self.shuffle_started || self.shuffle_cursor > 0 || self.current_index.is_some();
            return self.shuffle_cursor + usize::from(has_started);
        }
        self.current_index.map_or(0, |index| index + 1)
    }

    /// The index in `items` of what plays next, wrapping with the repeat-queue mode.
    fn next_index(&self) -> Option<usize> {
        let wrapped = || {
            (self.loop_mode == LoopMode::Queue)
                .then(|| self.index_at(0))
                .flatten()
        };
        self.index_at(self.next_position()).or_else(wrapped)
    }
}
