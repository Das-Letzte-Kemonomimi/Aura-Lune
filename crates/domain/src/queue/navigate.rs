//! What plays next, what played before, and what to look ahead to.

use super::*;

impl PlaybackQueue {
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

    /// A queue row plays, or a removed one still does (see [`Self::vacated_slot`]).
    pub(super) fn is_playing_something(&self) -> bool {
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
}
