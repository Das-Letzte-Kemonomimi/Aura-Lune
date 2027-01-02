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

/// Whether an artist is only the name of the service the song comes from, or none at all.
fn is_placeholder_artist(artist: &str) -> bool {
    matches!(
        artist.trim(),
        "" | "YouTube Music" | "Navidrome" | "Jellyfin" | "Unknown Artist"
    )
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
        let text = |value: Option<&str>| {
            let value = value.unwrap_or_default().trim();
            (!value.is_empty()).then(|| value.to_string())
        };
        let (title, artist, album) = (text(title), text(artist), text(album));
        let mut changed = false;
        let rows = self.items.iter_mut().chain(self.active_stream.as_mut());
        for item in rows.filter(|item| item.uri == uri) {
            let before = item.clone();
            if let Some(title) = &title {
                item.title.clone_from(title);
            }
            if let Some(artist) = &artist
                && is_placeholder_artist(&item.artist)
            {
                item.artist.clone_from(artist);
            }
            if album.is_some() && text(item.album.as_deref()).is_none() {
                item.album.clone_from(&album);
            }
            if item.duration_ms == 0 {
                item.duration_ms = duration_ms.unwrap_or(0);
            }
            changed |= *item != before;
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

    /// Names the library tracks of the rows anew, by address: merged copies are part of another
    /// track now. Every row plays the same file as before.
    pub fn relink_tracks(&mut self, by_uri: &HashMap<String, i64>) -> bool {
        let mut changed = false;
        for item in self.items.iter_mut().chain(&mut self.active_stream) {
            let track_id = by_uri.get(&item.uri).copied();
            if item.track_id.is_some() && track_id.is_some() && item.track_id != track_id {
                item.track_id = track_id;
                changed = true;
            }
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
            // It may sit anywhere in an older shuffled order; the rows before it would never play.
            self.rebuild_shuffle_order();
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

    /// Appends `items` at the end; while shuffling they are spread over what is still to play.
    pub fn extend(&mut self, items: impl IntoIterator<Item = QueueItem>) {
        let prev_len = self.items.len();
        self.items.extend(items);
        if self.items.len() == prev_len {
            return;
        }
        self.cleared_by_user = false;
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
        self.extend(items);
        let target = prev_len + offset.min(added - 1);
        self.select_index(target)
    }

    /// Inserts a track right after the one playing now ("Play next").
    pub fn add_next(&mut self, item: QueueItem) {
        if !self.items.is_empty() {
            self.place_cursor();
        }
        let insert_pos = match (self.current_index, self.vacated_slot) {
            (Some(idx), _) => idx + 1,
            // The removed playing track left a gap in the play order: "play next" fills it.
            (None, Some(_)) if self.shuffle => self.items.len(),
            (None, Some(slot)) => slot.min(self.items.len()),
            (None, None) => return self.add_item(item),
        };
        self.cleared_by_user = false;
        self.items.insert(insert_pos, item);
        self.bump_items_revision();
        self.insert_into_shuffle_order(insert_pos, true);
    }

    /// Removes an item from the queue by its unique ID.
    pub fn remove_item(&mut self, id: &str) -> Option<QueueItem> {
        let pos = self.items.iter().position(|i| i.id == id)?;
        self.remove_rows(|index, _| index == pos).pop()
    }

    /// Reorders the queue items (moves from from_idx to to_idx).
    pub fn move_item(&mut self, from_idx: usize, to_idx: usize) -> bool {
        if from_idx >= self.items.len() || to_idx >= self.items.len() {
            return false;
        }
        let insert_slot = to_idx + usize::from(to_idx > from_idx);
        from_idx == to_idx || self.move_items(&[from_idx], insert_slot)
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

        if self.shuffle && self.shuffle_order.len() == len {
            for entry in &mut self.shuffle_order {
                if let Some(&mapped) = old_to_new.get(*entry) {
                    *entry = mapped;
                }
            }
            self.align_shuffle_cursor();
        } else {
            self.rebuild_shuffle_order();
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
        self.extend(items);
        true
    }
}
