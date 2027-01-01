//! The tracks of a playlist and their order.

use super::*;

/// Takes the entries at `indices` out, as `(index, track_id)` in list order. Fails when the list has
/// no such entry.
fn take_entries(
    entries: &mut Vec<i64>,
    indices: &[usize],
) -> Result<Vec<(usize, i64)>, StorageError> {
    let chosen: BTreeSet<usize> = indices.iter().copied().collect();
    let len = entries.len();
    if let Some(index) = chosen.last().filter(|index| **index >= len) {
        return Err(StorageError::invalid(format!(
            "Playlist entry {index} is out of bounds (len {len})"
        )));
    }
    let (taken, kept): (Vec<_>, Vec<_>) = std::mem::take(entries)
        .into_iter()
        .enumerate()
        .partition(|(index, _)| chosen.contains(index));
    entries.extend(kept.into_iter().map(|(_, track_id)| track_id));
    Ok(taken)
}

impl Database {
    /// Changes the entries of a playlist in one transaction. Positions are renumbered `0..n`.
    async fn edit_playlist<T>(
        &self,
        playlist_id: i64,
        edit: impl FnOnce(&mut Vec<i64>) -> Result<T, StorageError>,
    ) -> Result<T, StorageError> {
        let mut tx = self.begin_write().await?;
        let mut entries = playlist_entries(&mut tx, playlist_id).await?;
        let result = edit(&mut entries)?;
        write_playlist_entries(&mut tx, playlist_id, &entries).await?;
        tx.commit().await?;
        Ok(result)
    }

    /// Appends a track to the end of the chosen playlist.
    pub async fn add_track_to_playlist(
        &self,
        playlist_id: i64,
        track_id: i64,
    ) -> Result<(), StorageError> {
        self.add_tracks_to_playlist(playlist_id, &[track_id])
            .await?;
        Ok(())
    }

    /// Appends many tracks to a playlist in a single transaction, preserving slice order.
    pub async fn add_tracks_to_playlist(
        &self,
        playlist_id: i64,
        track_ids: &[i64],
    ) -> Result<usize, StorageError> {
        if track_ids.is_empty() {
            return Ok(0);
        }
        let mut tx = self.begin_write().await?;
        let end: i64 = sqlx::query_scalar(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM playlist_tracks WHERE playlist_id = ?1;",
        )
        .bind(playlist_id)
        .fetch_one(&mut *tx)
        .await?;
        append_playlist_entries(&mut tx, playlist_id, track_ids, end).await?;
        touch_playlist_conn(&mut tx, playlist_id).await?;
        tx.commit().await?;
        Ok(track_ids.len())
    }

    /// Removes one entry from a playlist.
    ///
    /// `entry_index` is the 0-based index in the list ordered by `position`. A playlist may hold
    /// the same track several times, so the index picks the copy. The entry is removed only when
    /// its track is `track_id`, which guards against a stale view.
    pub async fn remove_track_from_playlist(
        &self,
        playlist_id: i64,
        entry_index: usize,
        track_id: i64,
    ) -> Result<(), StorageError> {
        self.edit_playlist(playlist_id, |entries| {
            if entries.get(entry_index) != Some(&track_id) {
                return Err(StorageError::invalid(format!(
                    "Playlist entry {entry_index} is not track {track_id}; the playlist changed"
                )));
            }
            entries.remove(entry_index);
            Ok(())
        })
        .await
    }

    /// Removes multiple entry indices from a playlist in one transaction and returns the removed
    /// `(original_index, track_id)` pairs in ascending index order.
    pub async fn remove_tracks_from_playlist(
        &self,
        playlist_id: i64,
        entry_indices: &[usize],
    ) -> Result<Vec<(usize, i64)>, StorageError> {
        if entry_indices.is_empty() {
            return Ok(Vec::new());
        }
        self.edit_playlist(playlist_id, |entries| take_entries(entries, entry_indices))
            .await
    }

    /// Moves one or more entries (`from_indices`) to `insert_slot` (in the pre-move list coordinates),
    /// preserving the relative order of moved entries.
    pub async fn move_playlist_tracks(
        &self,
        playlist_id: i64,
        from_indices: &[usize],
        insert_slot: usize,
    ) -> Result<Vec<i64>, StorageError> {
        if from_indices.is_empty() {
            return playlist_entries(&mut *self.pool.acquire().await?, playlist_id).await;
        }
        self.edit_playlist(playlist_id, |entries| {
            if entries.is_empty() {
                return Ok(Vec::new());
            }
            let slot = insert_slot.min(entries.len());
            let moved = take_entries(entries, from_indices)?;
            let target = slot - moved.iter().filter(|(index, _)| *index < slot).count();
            entries.splice(
                target..target,
                moved.into_iter().map(|(_, track_id)| track_id),
            );
            Ok(entries.clone())
        })
        .await
    }

    /// Replaces the ordered track entries of a playlist in one transaction.
    pub async fn replace_playlist_tracks(
        &self,
        playlist_id: i64,
        track_ids: &[i64],
    ) -> Result<(), StorageError> {
        self.edit_playlist(playlist_id, |entries| {
            *entries = track_ids.to_vec();
            Ok(())
        })
        .await
    }

    /// Inserts one entry into a playlist at `entry_index` (0-based, in `position` order; past the
    /// end appends) and shifts the later entries up. Undo for [`Self::remove_track_from_playlist`].
    pub async fn insert_track_into_playlist(
        &self,
        playlist_id: i64,
        entry_index: usize,
        track_id: i64,
    ) -> Result<(), StorageError> {
        self.edit_playlist(playlist_id, |entries| {
            entries.insert(entry_index.min(entries.len()), track_id);
            Ok(())
        })
        .await
    }

    /// Returns a playlist's tracks in `position` order.
    pub async fn get_playlist_tracks(
        &self,
        playlist_id: i64,
    ) -> Result<Vec<TrackRecord>, StorageError> {
        Ok(sqlx::query_as(
            r#"
            -- Every column: favourites, rating, BPM and ReplayGain are visible in playlists too.
            SELECT t.*
            FROM tracks t
            JOIN playlist_tracks pt ON t.id = pt.track_id
            WHERE pt.playlist_id = ?1
            ORDER BY pt.position ASC;
            "#,
        )
        .bind(playlist_id)
        .fetch_all(&self.pool)
        .await?)
    }
}
