//! The tracks of a playlist and their order.

use super::*;

impl Database {
    /// Appends a track to the end of the chosen playlist.
    pub async fn add_track_to_playlist(
        &self,
        playlist_id: i64,
        track_id: i64,
    ) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        // The position is computed in the same statement as the insert, so two parallel adds
        // do not get the same position.
        sqlx::query(
            r#"
            INSERT INTO playlist_tracks (playlist_id, track_id, position)
            SELECT ?1, ?2, COALESCE(MAX(position), -1) + 1
            FROM playlist_tracks WHERE playlist_id = ?1;
            "#,
        )
        .bind(playlist_id)
        .bind(track_id)
        .execute(&mut *tx)
        .await?;
        touch_playlist_conn(&mut tx, playlist_id, unix_now_secs()).await?;
        tx.commit().await?;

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
        let mut tx = self.pool.begin().await?;
        let base_pos: i64 = sqlx::query_scalar(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM playlist_tracks WHERE playlist_id = ?1;",
        )
        .bind(playlist_id)
        .fetch_one(&mut *tx)
        .await?;

        append_playlist_entries(&mut tx, playlist_id, track_ids, base_pos).await?;
        touch_playlist_conn(&mut tx, playlist_id, unix_now_secs()).await?;
        tx.commit().await?;
        Ok(track_ids.len())
    }

    /// Removes one entry from a playlist.
    ///
    /// `entry_index` is the 0-based index in the list ordered by `position`. A playlist may hold
    /// the same track several times, so the index picks the copy. The entry is removed only when
    /// its track is `track_id`, which guards against a stale view. The remaining positions are
    /// renumbered `0..n` in the same transaction.
    pub async fn remove_track_from_playlist(
        &self,
        playlist_id: i64,
        entry_index: usize,
        track_id: i64,
    ) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let mut entries: Vec<i64> = sqlx::query_scalar(
            "SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position ASC;",
        )
        .bind(playlist_id)
        .fetch_all(&mut *tx)
        .await?;

        if entries.get(entry_index) != Some(&track_id) {
            return Err(domain::DomainError::Validation(format!(
                "Playlist entry {entry_index} is not track {track_id}; the playlist changed"
            ))
            .into());
        }
        entries.remove(entry_index);
        write_playlist_entries(&mut tx, playlist_id, &entries).await?;
        tx.commit().await?;
        Ok(())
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
        let mut tx = self.pool.begin().await?;
        let entries: Vec<i64> = sqlx::query_scalar(
            "SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position ASC;",
        )
        .bind(playlist_id)
        .fetch_all(&mut *tx)
        .await?;

        let unique: BTreeSet<usize> = entry_indices.iter().copied().collect();
        for &idx in &unique {
            if idx >= entries.len() {
                return Err(domain::DomainError::Validation(format!(
                    "Playlist entry {idx} is out of bounds (len {})",
                    entries.len()
                ))
                .into());
            }
        }

        let mut removed = Vec::with_capacity(unique.len());
        let mut kept = Vec::with_capacity(entries.len().saturating_sub(unique.len()));
        for (idx, track_id) in entries.into_iter().enumerate() {
            if unique.contains(&idx) {
                removed.push((idx, track_id));
            } else {
                kept.push(track_id);
            }
        }

        write_playlist_entries(&mut tx, playlist_id, &kept).await?;
        tx.commit().await?;
        Ok(removed)
    }

    /// Moves one or more entries (`from_indices`) to `insert_slot` (in the pre-move list coordinates),
    /// preserving the relative order of moved entries.
    pub async fn move_playlist_tracks(
        &self,
        playlist_id: i64,
        from_indices: &[usize],
        insert_slot: usize,
    ) -> Result<Vec<i64>, StorageError> {
        let mut tx = self.pool.begin().await?;
        let entries: Vec<i64> = sqlx::query_scalar(
            "SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position ASC;",
        )
        .bind(playlist_id)
        .fetch_all(&mut *tx)
        .await?;

        if from_indices.is_empty() || entries.is_empty() {
            return Ok(entries);
        }

        let len = entries.len();
        let selected: BTreeSet<usize> = from_indices.iter().copied().collect();
        for &idx in &selected {
            if idx >= len {
                return Err(domain::DomainError::Validation(format!(
                    "Playlist entry {idx} is out of bounds (len {len})"
                ))
                .into());
            }
        }

        let clamped_slot = insert_slot.min(len);
        let before_slot = selected.iter().filter(|&&idx| idx < clamped_slot).count();
        let target = clamped_slot - before_slot;

        let mut moved = Vec::with_capacity(selected.len());
        let mut remaining = Vec::with_capacity(len - selected.len());
        for (idx, tid) in entries.into_iter().enumerate() {
            if selected.contains(&idx) {
                moved.push(tid);
            } else {
                remaining.push(tid);
            }
        }

        let mut next = Vec::with_capacity(len);
        next.extend_from_slice(&remaining[..target]);
        next.extend_from_slice(&moved);
        next.extend_from_slice(&remaining[target..]);

        write_playlist_entries(&mut tx, playlist_id, &next).await?;
        tx.commit().await?;
        Ok(next)
    }

    /// Replaces the ordered track entries of a playlist in one transaction.
    pub async fn replace_playlist_tracks(
        &self,
        playlist_id: i64,
        track_ids: &[i64],
    ) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        write_playlist_entries(&mut tx, playlist_id, track_ids).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Inserts one entry into a playlist at `entry_index` (0-based, in `position` order; past the
    /// end appends) and shifts the later entries up. Undo for [`Self::remove_track_from_playlist`].
    pub async fn insert_track_into_playlist(
        &self,
        playlist_id: i64,
        entry_index: usize,
        track_id: i64,
    ) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let mut entries: Vec<i64> = sqlx::query_scalar(
            "SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position ASC;",
        )
        .bind(playlist_id)
        .fetch_all(&mut *tx)
        .await?;
        entries.insert(entry_index.min(entries.len()), track_id);
        write_playlist_entries(&mut tx, playlist_id, &entries).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Returns a playlist's tracks in `position` order.
    pub async fn get_playlist_tracks(
        &self,
        playlist_id: i64,
    ) -> Result<Vec<TrackRecord>, StorageError> {
        let rows = sqlx::query_as::<_, TrackRecord>(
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
        .await?;

        Ok(rows)
    }

    /// The file paths of every playlist's tracks in playlist order, by playlist id, in one query.
    /// Empty playlists have no entry.
    pub async fn list_playlist_track_paths(
        &self,
    ) -> Result<std::collections::HashMap<i64, Vec<String>>, StorageError> {
        let rows: Vec<(i64, String)> = sqlx::query_as(
            r#"
            SELECT pt.playlist_id, t.path
            FROM playlist_tracks pt
            JOIN tracks t ON t.id = pt.track_id
            ORDER BY pt.playlist_id, pt.position ASC;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        let mut paths = std::collections::HashMap::<i64, Vec<String>>::new();
        for (playlist_id, path) in rows {
            paths.entry(playlist_id).or_default().push(path);
        }
        Ok(paths)
    }
}
