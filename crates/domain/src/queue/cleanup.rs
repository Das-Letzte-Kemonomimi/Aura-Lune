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
    pub(super) fn keep_playing_track(&mut self) {
        if let Some(item) = self.current_index.and_then(|i| self.items.get(i)) {
            self.active_stream = Some(item.clone());
        }
    }
}
