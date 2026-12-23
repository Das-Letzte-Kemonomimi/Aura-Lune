//! The shuffled order of the queue and how it follows changes.

use super::mutate::{partition_and_move, slot_after_move};
use super::*;

/// Returns a new shuffle seed: the system clock mixed with a call counter
/// (two calls in the same nanosecond still get different seeds).
pub(super) fn fresh_shuffle_seed() -> u64 {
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

impl PlaybackQueue {
    /// Turns shuffle mode on or off.
    pub fn set_shuffle(&mut self, enabled: bool) {
        self.shuffle = enabled;
        self.rebuild_shuffle_order();
    }

    pub(super) fn align_shuffle_cursor(&mut self) {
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

    pub(super) fn insert_into_shuffle_order(&mut self, inserted_idx: usize, play_next: bool) {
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
    pub(super) fn append_to_shuffle_order(&mut self, first_new: usize) {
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

    pub(super) fn remove_from_shuffle_order(&mut self, removed_idx: usize) {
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

    pub(super) fn move_in_shuffle_order(&mut self, from_idx: usize, to_idx: usize) {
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

    pub(super) fn rebuild_shuffle_order(&mut self) {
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
}
