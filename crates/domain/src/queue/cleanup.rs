//! Bulk removal: duplicates, played tracks and the like.

use super::shuffle::fresh_shuffle_seed;
use super::*;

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

impl PlaybackQueue {
    /// Removes multiple items by their unique IDs in a single O(N) pass.
    pub fn remove_items(&mut self, ids: &HashSet<String>) -> usize {
        self.remove_rows(|_, item| ids.contains(&item.id)).len()
    }

    /// Removes the rows that `is_removed` picks by their index and item, and returns them.
    pub(super) fn remove_rows(
        &mut self,
        is_removed: impl Fn(usize, &QueueItem) -> bool,
    ) -> Vec<QueueItem> {
        let old_len = self.items.len();
        let mut kept = Vec::with_capacity(old_len);
        let mut removed = Vec::new();
        // The new index of every old row, `None` for the removed ones.
        let mut moved_to: Vec<Option<usize>> = Vec::with_capacity(old_len);
        for (index, item) in std::mem::take(&mut self.items).into_iter().enumerate() {
            if is_removed(index, &item) {
                if Some(index) == self.current_index {
                    // The track keeps playing outside the rows.
                    self.active_stream = Some(item.clone());
                }
                moved_to.push(None);
                removed.push(item);
            } else {
                moved_to.push(Some(kept.len()));
                kept.push(item);
            }
        }
        self.items = kept;
        if removed.is_empty() {
            return removed;
        }

        let new_index = |old: usize| moved_to.get(old).copied().flatten();
        let has_order = self.shuffle && self.shuffle_order.len() == old_len;
        let old_order = has_order.then(|| std::mem::take(&mut self.shuffle_order));
        // How many of the kept rows come before `position` of the old play order.
        let kept_before = |position: usize| match &old_order {
            Some(order) => order
                .iter()
                .take(position)
                .filter(|&&old| new_index(old).is_some())
                .count(),
            None => (0..position)
                .filter(|&old| new_index(old).is_some())
                .count(),
        };

        // The queue continues around the place a removed playing track left.
        let gap = match self.current_index {
            Some(index) if new_index(index).is_none() => {
                let position = old_order
                    .as_ref()
                    .and_then(|order| order.iter().position(|&old| old == index));
                Some(position.unwrap_or(index))
            }
            _ => self.vacated_slot,
        };
        self.vacated_slot = gap.filter(|_| !self.items.is_empty()).map(kept_before);
        self.current_index = self.current_index.and_then(new_index);

        match old_order {
            Some(order) => {
                self.shuffle_order = order.into_iter().filter_map(new_index).collect();
                self.align_shuffle_cursor();
            }
            None => self.rebuild_shuffle_order(),
        }
        self.bump_items_revision();
        removed
    }

    /// Runs a bulk cleanup operation on the queue, returning the count of affected tracks.
    pub fn cleanup(&mut self, action: QueueCleanupAction) -> usize {
        match action {
            QueueCleanupAction::RemovePlayed => {
                let played = match self.vacated_slot {
                    Some(slot) => slot,
                    None if self.current_index.is_some() => self.next_position() - 1,
                    None => 0,
                };
                self.remove_positions(0..played)
            }
            QueueCleanupAction::ClearUpcoming if !self.is_playing_something() => {
                let count = self.items.len();
                if count > 0 {
                    self.clear();
                }
                count
            }
            QueueCleanupAction::ClearUpcoming => {
                self.remove_positions(self.next_position()..self.order_len())
            }
            QueueCleanupAction::Deduplicate => {
                // The playing track's key comes first, so a copy earlier in the queue is dropped
                // instead of the active item.
                // A stream beside the queue is none of its rows.
                let playing = self.current_item().filter(|_| self.is_playing_something());
                let mut seen: HashSet<DedupeKey<'_>> =
                    playing.map(dedupe_key).into_iter().collect();
                let duplicates: HashSet<usize> = self
                    .items
                    .iter()
                    .enumerate()
                    .filter(|(index, item)| {
                        Some(*index) != self.current_index && !seen.insert(dedupe_key(item))
                    })
                    .map(|(index, _)| index)
                    .collect();
                self.remove_rows(|index, _| duplicates.contains(&index))
                    .len()
            }
            QueueCleanupAction::ShuffleUpcoming => {
                let start = self.next_position();
                let count = self.order_len().saturating_sub(start);
                if count <= 1 {
                    return 0;
                }
                let mut rng = SplitMix64::new(fresh_shuffle_seed());
                if self.follows_shuffle_order() {
                    rng.shuffle(&mut self.shuffle_order[start..]);
                } else {
                    rng.shuffle(&mut self.items[start..]);
                }
                self.bump_items_revision();
                count
            }
        }
    }

    /// Removes the rows at these positions of the play order.
    fn remove_positions(&mut self, positions: std::ops::Range<usize>) -> usize {
        let indices: HashSet<usize> = positions.filter_map(|at| self.index_at(at)).collect();
        self.remove_rows(|index, _| indices.contains(&index)).len()
    }

    /// Emptying the queue does not stop the audio, so the current track stays known as a
    /// stream outside the queue (and Autoplay can continue from it).
    pub(super) fn keep_playing_track(&mut self) {
        if let Some(item) = self.current_index.and_then(|i| self.items.get(i)) {
            self.active_stream = Some(item.clone());
        }
    }
}
