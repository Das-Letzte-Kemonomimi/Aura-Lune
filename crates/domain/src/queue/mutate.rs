//! Adding, moving and changing single items.

use super::*;

/// What a block move did to the order.
pub(super) struct BlockMove {
    /// `old index -> new index` of every entry.
    pub(super) old_to_new: Vec<usize>,
    /// Where the moved block starts in the new order.
    block_start: usize,
    block_len: usize,
}

impl BlockMove {
    /// Where a slot between two entries lands: it keeps its place among the entries that did not
    /// move, and a block dropped right at it comes after it.
    pub(super) fn slot_after(&self, slot: usize) -> usize {
        let block = self.block_start..self.block_start + self.block_len;
        let kept_before = self.old_to_new[..slot.min(self.old_to_new.len())]
            .iter()
            .filter(|new_idx| !block.contains(new_idx))
            .count();
        if self.block_start < kept_before {
            kept_before + self.block_len
        } else {
            kept_before
        }
    }
}

/// Moves selected elements of `vec` into `insert_slot` (`0..=len`) as one block.
pub(super) fn partition_and_move<T>(
    vec: &mut Vec<T>,
    from_indices: &[usize],
    insert_slot: usize,
) -> Option<BlockMove> {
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
    Some(BlockMove {
        old_to_new,
        block_start: rest_before,
        block_len: selected_count,
    })
}

impl PlaybackQueue {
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
            if let Some(t) = title.map(str::trim).filter(|s| !s.is_empty())
                && (item.title.trim().is_empty() || item.title != t)
            {
                item.title = t.to_string();
                *dirty = true;
            }
            if let Some(a) = artist.map(str::trim).filter(|s| !s.is_empty())
                && (item.artist.trim().is_empty()
                    || matches!(
                        item.artist.as_str(),
                        "YouTube Music" | "Navidrome" | "Jellyfin" | "Unknown Artist"
                    ))
            {
                item.artist = a.to_string();
                *dirty = true;
            }
            if let Some(alb) = album.map(str::trim).filter(|s| !s.is_empty())
                && item
                    .album
                    .as_deref()
                    .map(str::trim)
                    .is_none_or(str::is_empty)
            {
                item.album = Some(alb.to_string());
                *dirty = true;
            }
            if let Some(ms) = duration_ms.filter(|&d| d > 0)
                && item.duration_ms == 0
            {
                item.duration_ms = ms;
                *dirty = true;
            }
        };

        for item in &mut self.items {
            if item.uri == uri {
                apply(item, &mut changed);
            }
        }
        if let Some(ref mut active) = self.active_stream
            && active.uri == uri
        {
            apply(active, &mut changed);
        }
        if changed {
            self.bump_items_revision();
        }
        changed
    }

    /// Puts other items in place of those with the addresses in `by_uri`. The rows keep their ids
    /// and places, and the one playing now stays: the engine has it loaded under its address.
    pub fn replace_waiting_items(&mut self, by_uri: &HashMap<String, QueueItem>) -> bool {
        let mut changed = false;
        for (index, item) in self.items.iter_mut().enumerate() {
            if self.current_index == Some(index) {
                continue;
            }
            let Some(replacement) = by_uri.get(&item.uri) else {
                continue;
            };
            *item = QueueItem {
                id: std::mem::take(&mut item.id),
                ..replacement.clone()
            };
            changed = true;
        }
        if changed {
            self.bump_items_revision();
        }
        changed
    }

    /// Gives a queue without a cursor one, after items were added: the first item becomes current.
    /// While something outside the queue plays, that stays current and the first item is next.
    fn place_cursor(&mut self) {
        if self.is_playing_something() {
            return;
        }
        if self.active_stream.is_some() {
            self.vacated_slot = Some(0);
        } else {
            self.current_index = Some(0);
        }
    }

    /// Appends a track to the end of the queue.
    pub fn add_item(&mut self, item: QueueItem) {
        let inserted_idx = self.items.len();
        self.cleared_by_user = false;
        self.items.push(item);
        self.place_cursor();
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
        self.place_cursor();
        self.bump_items_revision();
        self.rebuild_shuffle_order();
    }

    /// Appends `items` at the end; while shuffling they are spread over what is still to play.
    fn append_all(&mut self, items: Vec<QueueItem>) {
        let prev_len = self.items.len();
        self.cleared_by_user = false;
        self.items.extend(items);
        self.place_cursor();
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
        if !self.items.is_empty() {
            self.place_cursor();
        }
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
        } else if let Some(slot) = self.vacated_slot
            && !self.shuffle
            && pos < slot
        {
            self.vacated_slot = Some(slot - 1);
        }

        self.bump_items_revision();
        self.remove_from_shuffle_order(pos);
        Some(removed)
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
        let Some(block_move) = partition_and_move(&mut self.items, from_indices, insert_slot)
        else {
            return false;
        };
        let old_to_new = &block_move.old_to_new;

        if let Some(cur) = self.current_index {
            self.current_index = Some(old_to_new[cur]);
        } else if let Some(slot) = self.vacated_slot.filter(|_| !self.shuffle) {
            self.vacated_slot = Some(block_move.slot_after(slot));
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
        if self.items.is_empty()
            && let Some(playing) = self.active_stream.take()
        {
            self.add_item(playing);
        }
        // Not `extend`, which would reshuffle the already played tracks back into the queue.
        self.append_all(items);
        true
    }
}
