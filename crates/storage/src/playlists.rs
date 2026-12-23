//! Playlists, playlist tracks and the playback queue state.

use crate::{Database, QueueCursorState, StorageError, TrackRecord};
use sqlx::Row;
use std::collections::{BTreeSet, HashMap};

/// Covers and artists shown on a playlist card.
const PREVIEW_COVERS: i64 = 4;
const PREVIEW_ARTISTS: usize = 3;

fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

async fn touch_playlist_conn(
    conn: &mut sqlx::SqliteConnection,
    playlist_id: i64,
    now: i64,
) -> Result<(), StorageError> {
    sqlx::query("UPDATE playlists SET updated_at = ?1 WHERE id = ?2;")
        .bind(now)
        .bind(playlist_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Inserts `track_ids` in order at positions `first_position..`, in one statement.
async fn append_playlist_entries(
    tx: &mut sqlx::SqliteConnection,
    playlist_id: i64,
    track_ids: &[i64],
    first_position: i64,
) -> Result<(), StorageError> {
    // The keys of a JSON array are its indexes.
    sqlx::query(
        "INSERT INTO playlist_tracks (playlist_id, track_id, position)
         SELECT ?1, value, ?3 + key FROM json_each(?2);",
    )
    .bind(playlist_id)
    .bind(serde_json::to_string(track_ids)?)
    .bind(first_position)
    .execute(tx)
    .await?;
    Ok(())
}

/// Rewrites a playlist as `track_ids` at positions `0..n`. The primary key includes `track_id` and
/// `position`, so rewriting the rows is simpler and safer than shifting positions in place.
async fn write_playlist_entries(
    tx: &mut sqlx::SqliteConnection,
    playlist_id: i64,
    track_ids: &[i64],
) -> Result<(), StorageError> {
    sqlx::query("DELETE FROM playlist_tracks WHERE playlist_id = ?1;")
        .bind(playlist_id)
        .execute(&mut *tx)
        .await?;
    append_playlist_entries(tx, playlist_id, track_ids, 0).await?;
    touch_playlist_conn(tx, playlist_id, unix_now()).await?;
    Ok(())
}

impl Database {
    /// Creates a new playlist and returns its ID.
    pub async fn create_playlist(&self, name: &str) -> Result<i64, StorageError> {
        self.create_playlist_with_details(name, "", false).await
    }

    /// Creates a new playlist with optional description and pin state and returns its ID.
    pub async fn create_playlist_with_details(
        &self,
        name: &str,
        description: &str,
        pinned: bool,
    ) -> Result<i64, StorageError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(domain::DomainError::Validation(
                "Playlist name cannot be empty".to_string(),
            )
            .into());
        }
        let now = unix_now();
        let clean_desc = description.trim();

        let rec = sqlx::query(
            r#"
            INSERT INTO playlists (name, description, created_at, updated_at, pinned)
            VALUES (?1, ?2, ?3, ?3, ?4)
            RETURNING id;
            "#,
        )
        .bind(trimmed)
        .bind(clean_desc)
        .bind(now)
        .bind(if pinned { 1_i64 } else { 0_i64 })
        .fetch_one(&self.pool)
        .await?;

        Ok(rec.get::<i64, _>("id"))
    }

    /// Updates a playlist's name, description, and pinned flag.
    pub async fn update_playlist_details(
        &self,
        playlist_id: i64,
        name: &str,
        description: &str,
        pinned: bool,
    ) -> Result<(), StorageError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(domain::DomainError::Validation(
                "Playlist name cannot be empty".to_string(),
            )
            .into());
        }
        let clean_desc = description.trim();
        let now = unix_now();

        let duplicate: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM playlists WHERE name = ?1 AND id != ?2;")
                .bind(trimmed)
                .bind(playlist_id)
                .fetch_one(&self.pool)
                .await?;
        if duplicate > 0 {
            return Err(domain::DomainError::Validation(format!(
                "A playlist named '{trimmed}' already exists"
            ))
            .into());
        }

        let res = sqlx::query(
            r#"
            UPDATE playlists
            SET name = ?1, description = ?2, pinned = ?3, updated_at = ?4
            WHERE id = ?5;
            "#,
        )
        .bind(trimmed)
        .bind(clean_desc)
        .bind(if pinned { 1_i64 } else { 0_i64 })
        .bind(now)
        .bind(playlist_id)
        .execute(&self.pool)
        .await?;

        if res.rows_affected() == 0 {
            return Err(domain::DomainError::Validation(format!(
                "Playlist {playlist_id} not found"
            ))
            .into());
        }
        Ok(())
    }

    /// Updates a playlist's pinned state.
    pub async fn set_playlist_pinned(
        &self,
        playlist_id: i64,
        pinned: bool,
    ) -> Result<(), StorageError> {
        let res = sqlx::query("UPDATE playlists SET pinned = ?1, updated_at = ?2 WHERE id = ?3;")
            .bind(if pinned { 1_i64 } else { 0_i64 })
            .bind(unix_now())
            .bind(playlist_id)
            .execute(&self.pool)
            .await?;

        if res.rows_affected() == 0 {
            return Err(domain::DomainError::Validation(format!(
                "Playlist {playlist_id} not found"
            ))
            .into());
        }
        Ok(())
    }

    /// Returns the stored custom cover filename for a playlist, if any.
    pub async fn get_playlist_cover_path(
        &self,
        playlist_id: i64,
    ) -> Result<Option<String>, StorageError> {
        let row: Option<Option<String>> =
            sqlx::query_scalar("SELECT cover_path FROM playlists WHERE id = ?1;")
                .bind(playlist_id)
                .fetch_optional(&self.pool)
                .await?;
        Ok(row.flatten().filter(|s| !s.trim().is_empty()))
    }

    /// Counts how many playlists currently reference `cover_path` (so shared hashed covers stay intact).
    pub async fn count_playlists_using_cover(&self, cover_path: &str) -> Result<i64, StorageError> {
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM playlists WHERE cover_path = ?1;")
                .bind(cover_path)
                .fetch_one(&self.pool)
                .await?;
        Ok(count)
    }

    /// Sets or clears a playlist's custom cover filename and returns the previous filename, if any.
    pub async fn set_playlist_cover_path(
        &self,
        playlist_id: i64,
        cover_path: Option<&str>,
    ) -> Result<Option<String>, StorageError> {
        let mut tx = self.pool.begin().await?;
        let previous: Option<Option<String>> =
            sqlx::query_scalar("SELECT cover_path FROM playlists WHERE id = ?1;")
                .bind(playlist_id)
                .fetch_optional(&mut *tx)
                .await?;
        let Some(prev) = previous else {
            return Err(domain::DomainError::Validation(format!(
                "Playlist {playlist_id} not found"
            ))
            .into());
        };
        sqlx::query("UPDATE playlists SET cover_path = ?1, updated_at = ?2 WHERE id = ?3;")
            .bind(cover_path)
            .bind(unix_now())
            .bind(playlist_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(prev.filter(|s| !s.trim().is_empty()))
    }

    /// Deletes a playlist with all its track entries.
    pub async fn delete_playlist(&self, playlist_id: i64) -> Result<(), StorageError> {
        sqlx::query("DELETE FROM playlists WHERE id = ?1;")
            .bind(playlist_id)
            .execute(&self.pool)
            .await?;

        Ok(())
    }

    /// Returns every playlist with track stats, deduplicated cover art refs, and artist previews.
    ///
    /// Three queries however many playlists there are; SQLite picks the previews, so the tracks
    /// themselves are never loaded. Cover paths in `cover_urls` and
    /// `custom_cover_url` are raw storage values; the IPC layer maps them to `auralune-media://` URLs.
    pub async fn list_playlists(&self) -> Result<Vec<domain::Playlist>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT
                p.id,
                p.name,
                p.description,
                p.created_at,
                p.updated_at,
                p.cover_path,
                p.pinned,
                COUNT(pt.track_id) as track_count,
                COALESCE(SUM(t.duration_ms), 0) as total_duration_ms,
                MAX(
                    CASE
                        WHEN COALESCE(t.bit_depth, 0) >= 24 OR COALESCE(t.sample_rate, 0) > 48000
                        THEN 1
                        ELSE 0
                    END
                ) as has_hi_res
            FROM playlists p
            LEFT JOIN playlist_tracks pt ON p.id = pt.playlist_id
            LEFT JOIN tracks t ON t.id = pt.track_id
            GROUP BY p.id
            ORDER BY p.pinned DESC, p.updated_at DESC, p.name ASC;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        // The first covers of each playlist; albums that share a cover count once.
        let covers: Vec<(i64, i64, String)> = sqlx::query_as(
            r#"
            WITH firsts AS (
                SELECT pt.playlist_id, t.album_id, TRIM(a.cover_path) AS cover,
                       MIN(pt.position) AS first
                FROM playlist_tracks pt
                JOIN tracks t ON t.id = pt.track_id
                JOIN albums a ON a.id = t.album_id
                WHERE TRIM(a.cover_path) != ''
                GROUP BY pt.playlist_id, TRIM(a.cover_path)
            ), ranked AS (
                SELECT *, ROW_NUMBER() OVER (PARTITION BY playlist_id ORDER BY first) AS rank
                FROM firsts
            )
            SELECT playlist_id, album_id, cover FROM ranked
            WHERE rank <= ?1 ORDER BY playlist_id, rank;
            "#,
        )
        .bind(PREVIEW_COVERS)
        .fetch_all(&self.pool)
        .await?;
        let artists: Vec<(i64, String)> = sqlx::query_as(
            r#"
            WITH firsts AS (
                SELECT pt.playlist_id, TRIM(t.artist) AS artist, MIN(pt.position) AS first
                FROM playlist_tracks pt
                JOIN tracks t ON t.id = pt.track_id
                WHERE TRIM(t.artist) != ''
                GROUP BY pt.playlist_id, LOWER(TRIM(t.artist))
            ), ranked AS (
                SELECT *, ROW_NUMBER() OVER (PARTITION BY playlist_id ORDER BY first) AS rank
                FROM firsts
            )
            SELECT playlist_id, artist FROM ranked
            WHERE rank <= ?1 ORDER BY playlist_id, rank;
            "#,
        )
        // Some to spare: SQLite does not see that "Żółć" and "żółć" are one artist.
        .bind(PREVIEW_ARTISTS as i64 * 3)
        .fetch_all(&self.pool)
        .await?;

        #[derive(Default)]
        struct Preview {
            cover_urls: Vec<String>,
            cover_album_ids: Vec<i64>,
            artists: Vec<String>,
        }
        let mut previews: HashMap<i64, Preview> = HashMap::with_capacity(rows.len());
        for (playlist_id, album_id, cover) in covers {
            let preview = previews.entry(playlist_id).or_default();
            preview.cover_album_ids.push(album_id);
            preview.cover_urls.push(cover);
        }
        for (playlist_id, artist) in artists {
            let shown = &mut previews.entry(playlist_id).or_default().artists;
            let is_new = |name: &String| name.to_lowercase() != artist.to_lowercase();
            if shown.len() < PREVIEW_ARTISTS && shown.iter().all(is_new) {
                shown.push(artist);
            }
        }

        let playlists = rows
            .into_iter()
            .map(|r| {
                let id: i64 = r.get("id");
                let created_at: i64 = r.get("created_at");
                let raw_updated_at: i64 = r.get("updated_at");
                let updated_at = if raw_updated_at > 0 {
                    raw_updated_at
                } else {
                    created_at
                };
                let custom_cover_url: Option<String> = r
                    .get::<Option<String>, _>("cover_path")
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let preview = previews.remove(&id).unwrap_or_default();

                domain::Playlist {
                    id,
                    name: r.get("name"),
                    created_at,
                    track_count: r.get::<i64, _>("track_count") as usize,
                    description: r.get("description"),
                    updated_at,
                    pinned: r.get::<i64, _>("pinned") != 0,
                    total_duration_ms: r.get("total_duration_ms"),
                    cover_urls: preview.cover_urls,
                    cover_album_ids: preview.cover_album_ids,
                    custom_cover_url,
                    preview_artists: preview.artists,
                    has_hi_res: r.get::<i64, _>("has_hi_res") != 0,
                }
            })
            .collect();

        Ok(playlists)
    }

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
        touch_playlist_conn(&mut tx, playlist_id, unix_now()).await?;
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
        touch_playlist_conn(&mut tx, playlist_id, unix_now()).await?;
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

    /// Clones a playlist's description, custom cover, and ordered tracks under `new_name`.
    pub async fn duplicate_playlist(
        &self,
        playlist_id: i64,
        new_name: &str,
    ) -> Result<i64, StorageError> {
        let trimmed = new_name.trim();
        if trimmed.is_empty() {
            return Err(domain::DomainError::Validation(
                "Playlist name cannot be empty".to_string(),
            )
            .into());
        }

        let mut tx = self.pool.begin().await?;
        let source = sqlx::query("SELECT description, cover_path FROM playlists WHERE id = ?1;")
            .bind(playlist_id)
            .fetch_optional(&mut *tx)
            .await?;
        let Some(row) = source else {
            return Err(domain::DomainError::Validation(format!(
                "Playlist {playlist_id} not found"
            ))
            .into());
        };
        let description: String = row.get("description");
        let cover_path: Option<String> = row.get("cover_path");

        let track_ids: Vec<i64> = sqlx::query_scalar(
            "SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position ASC;",
        )
        .bind(playlist_id)
        .fetch_all(&mut *tx)
        .await?;

        let now = unix_now();
        let new_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO playlists (name, description, created_at, updated_at, cover_path, pinned)
            VALUES (?1, ?2, ?3, ?3, ?4, 0)
            RETURNING id;
            "#,
        )
        .bind(trimmed)
        .bind(description)
        .bind(now)
        .bind(cover_path)
        .fetch_one(&mut *tx)
        .await?;

        append_playlist_entries(&mut tx, new_id, &track_ids, 0).await?;
        tx.commit().await?;
        Ok(new_id)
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

    /// Stores the current playback queue state (items + cursor) and clears any stale cursor overlay.
    pub async fn save_queue_state(
        &self,
        queue: &domain::PlaybackQueue,
    ) -> Result<(), StorageError> {
        let queue_json = serde_json::to_string(queue)?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;

        sqlx::query(
            r#"
            INSERT INTO queue_state (id, queue_json, cursor_json, updated_at)
            VALUES (1, ?1, NULL, ?2)
            ON CONFLICT(id) DO UPDATE SET
                queue_json = excluded.queue_json,
                cursor_json = NULL,
                updated_at = excluded.updated_at;
            "#,
        )
        .bind(queue_json)
        .bind(now)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Updates only the persisted queue cursor/modes without rewriting `queue_json`.
    ///
    /// Returns `Ok(false)` when no `queue_state` row exists yet so the caller can fall back to
    /// saving the full queue state.
    pub async fn save_queue_cursor(&self, cursor: &QueueCursorState) -> Result<bool, StorageError> {
        let cursor_json = serde_json::to_string(cursor)?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;

        let res =
            sqlx::query("UPDATE queue_state SET cursor_json = ?1, updated_at = ?2 WHERE id = 1;")
                .bind(cursor_json)
                .bind(now)
                .execute(&self.pool)
                .await?;

        Ok(res.rows_affected() > 0)
    }

    /// Loads the stored playback queue state, overlaying any newer cursor-only update.
    pub async fn load_queue_state(&self) -> Result<Option<domain::PlaybackQueue>, StorageError> {
        let row =
            sqlx::query("SELECT queue_json, cursor_json FROM queue_state WHERE id = 1 LIMIT 1;")
                .fetch_optional(&self.pool)
                .await?;

        if let Some(r) = row {
            let json_str: String = r.get("queue_json");
            let mut q: domain::PlaybackQueue = serde_json::from_str(&json_str)?;
            if let Ok(Some(cursor_str)) = r.try_get::<Option<String>, _>("cursor_json") {
                if !cursor_str.is_empty() {
                    let cursor: QueueCursorState = serde_json::from_str(&cursor_str)?;
                    q.current_index = cursor.current_index;
                    q.loop_mode = cursor.loop_mode;
                    q.shuffle = cursor.shuffle;
                    q.shuffle_cursor = cursor.shuffle_cursor;
                    q.vacated_slot = cursor.vacated_slot;
                }
            }
            Ok(Some(q))
        } else {
            Ok(None)
        }
    }
}
