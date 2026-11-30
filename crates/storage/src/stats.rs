//! Favourites, ratings, play counters and smart queries (smart playlists).

use crate::{Database, StorageError, TrackRecord};

impl Database {
    /// Toggles a track's favourite status (is_favorite).
    pub async fn toggle_favorite(&self, track_id: i64) -> Result<bool, StorageError> {
        // One statement: the read and the write cannot interleave with another toggle.
        let new_val: Option<bool> = sqlx::query_scalar(
            "UPDATE tracks SET is_favorite = NOT COALESCE(is_favorite, 0) WHERE id = ?1 RETURNING is_favorite;",
        )
        .bind(track_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(new_val.unwrap_or(false))
    }

    /// Resets a track's play counter.
    pub async fn reset_track_plays(&self, track_id: i64) -> Result<(), StorageError> {
        sqlx::query(
            "UPDATE tracks SET play_count = 0, total_play_time_ms = 0, last_played_at = NULL WHERE id = ?1;",
        )
        .bind(track_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Returns the tracks marked as favourites.
    pub async fn list_favorite_tracks(&self) -> Result<Vec<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks WHERE is_favorite = 1 ORDER BY artist, title;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(res)
    }

    /// Returns the recently played tracks (History).
    pub async fn list_recently_played_tracks(
        &self,
        limit: i64,
    ) -> Result<Vec<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks WHERE last_played_at IS NOT NULL ORDER BY last_played_at DESC LIMIT ?1;",
        )
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        Ok(res)
    }

    /// Returns the most played tracks (Top Played).
    pub async fn list_top_played_tracks(
        &self,
        limit: i64,
    ) -> Result<Vec<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks WHERE play_count > 0 ORDER BY play_count DESC LIMIT ?1;",
        )
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        Ok(res)
    }

    /// Returns Hi-Res Audio tracks (24-bit or a sample rate > 48000 Hz).
    pub async fn list_hires_tracks(&self) -> Result<Vec<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks WHERE (bit_depth IS NOT NULL AND bit_depth >= 24) OR sample_rate > 48000 ORDER BY artist, title;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(res)
    }

    /// Sets a track's star rating (0-5).
    pub async fn set_track_rating(&self, track_id: i64, rating: i64) -> Result<(), StorageError> {
        let clamped = rating.clamp(0, 5);
        sqlx::query("UPDATE tracks SET rating = ?1 WHERE id = ?2;")
            .bind(clamped)
            .bind(track_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Returns forgotten gems (played at least 3 times, not played in the last 30 days).
    pub async fn list_forgotten_tracks(
        &self,
        limit: i64,
    ) -> Result<Vec<TrackRecord>, StorageError> {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        let mut conn = self.pool.acquire().await?;
        forgotten_tracks(&mut conn, now, limit).await
    }

    /// Returns tracks with a high BPM (e.g. >= 130 BPM).
    pub async fn list_high_bpm_tracks(
        &self,
        min_bpm: f64,
    ) -> Result<Vec<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks WHERE bpm IS NOT NULL AND bpm >= ?1 ORDER BY bpm DESC;",
        )
        .bind(min_bpm)
        .fetch_all(&self.pool)
        .await?;
        Ok(res)
    }

    /// Returns the top-rated tracks (rating >= 4).
    pub async fn list_top_rated_tracks(&self) -> Result<Vec<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks WHERE rating IS NOT NULL AND rating >= 4 ORDER BY rating DESC, play_count DESC;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(res)
    }
}

/// Forgotten gems relative to `now_secs`; shared with the recap, which runs it inside its transaction.
pub(crate) async fn forgotten_tracks(
    conn: &mut sqlx::SqliteConnection,
    now_secs: i64,
    limit: i64,
) -> Result<Vec<TrackRecord>, StorageError> {
    let cutoff = now_secs - 30 * 24 * 60 * 60;
    let res = sqlx::query_as::<_, TrackRecord>(
        "SELECT * FROM tracks WHERE COALESCE(play_count, 0) >= 3 AND (last_played_at IS NULL OR last_played_at <= ?1) ORDER BY play_count DESC, last_played_at ASC LIMIT ?2;",
    )
    .bind(cutoff)
    .bind(limit)
    .fetch_all(&mut *conn)
    .await?;
    Ok(res)
}
