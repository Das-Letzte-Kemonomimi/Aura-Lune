//! Favourites, ratings and play counters.

use crate::{Database, StorageError};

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

    /// Sets a track's star rating (0-5).
    pub async fn set_track_rating(&self, track_id: i64, rating: i64) -> Result<(), StorageError> {
        sqlx::query("UPDATE tracks SET rating = ?1 WHERE id = ?2;")
            .bind(rating.clamp(0, 5))
            .bind(track_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}
