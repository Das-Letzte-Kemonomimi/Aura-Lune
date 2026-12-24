//! Autoplay queries: library tracks that can continue an ended queue.
//!
//! Lists go in as one JSON array each (`json_each`), so a queue of any length stays within
//! SQLite's bound parameter limit.

use crate::{Database, StorageError, TrackRecord};
use domain::autoplay::AutoplaySeed;

impl Database {
    /// Random tracks sharing a primary artist, album artist or genre with the seed, outside
    /// `exclude_ids`. With `played_before`, tracks played at or after that Unix time are left out.
    pub async fn list_autoplay_candidates(
        &self,
        seed: &AutoplaySeed,
        exclude_ids: &[i64],
        played_before: Option<i64>,
        limit: i64,
    ) -> Result<Vec<TrackRecord>, StorageError> {
        // `tracks.genre` holds several genres joined with "; ".
        let res = sqlx::query_as::<_, TrackRecord>(
            r#"
            SELECT * FROM tracks t
            WHERE t.id NOT IN (SELECT value FROM json_each(?1))
              AND (?2 IS NULL OR t.last_played_at IS NULL OR t.last_played_at < ?2)
              AND (
                  t.id IN (
                      SELECT ta.track_id FROM artists ar
                      JOIN track_artists ta ON ta.artist_id = ar.id AND ta.role = 'primary'
                      WHERE ar.name IN (SELECT value FROM json_each(?3))
                  )
                  -- Also finds tracks that have no credits yet.
                  OR LOWER(t.artist) IN (SELECT LOWER(value) FROM json_each(?3))
                  OR LOWER(t.album_artist) IN (SELECT LOWER(value) FROM json_each(?4))
                  OR EXISTS (
                      SELECT 1 FROM json_each(?5) AS g
                      WHERE instr(
                          ';' || REPLACE(LOWER(t.genre), '; ', ';') || ';',
                          ';' || LOWER(g.value) || ';'
                      ) > 0
                  )
              )
            ORDER BY RANDOM()
            LIMIT ?6;
            "#,
        )
        .bind(serde_json::to_string(exclude_ids)?)
        .bind(played_before)
        .bind(serde_json::to_string(&seed.artists)?)
        .bind(serde_json::to_string(&seed.album_artists)?)
        .bind(serde_json::to_string(&seed.genres)?)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        Ok(res)
    }

    /// Any tracks outside `exclude_ids`, for when nothing resembles the seed: favourites and
    /// played tracks first, then the rest, each group in random order.
    pub async fn list_autoplay_fallback(
        &self,
        exclude_ids: &[i64],
        limit: i64,
    ) -> Result<Vec<TrackRecord>, StorageError> {
        let res = sqlx::query_as::<_, TrackRecord>(
            r#"
            SELECT * FROM tracks
            WHERE id NOT IN (SELECT value FROM json_each(?1))
            ORDER BY (COALESCE(is_favorite, 0) = 1 OR COALESCE(play_count, 0) > 0) DESC, RANDOM()
            LIMIT ?2;
            "#,
        )
        .bind(serde_json::to_string(exclude_ids)?)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        Ok(res)
    }

    /// Ids of tracks skipped in a play that started at or after `since` (Unix seconds).
    pub async fn list_recently_skipped_ids(&self, since: i64) -> Result<Vec<i64>, StorageError> {
        let ids = sqlx::query_scalar(
            "SELECT DISTINCT track_id FROM play_events WHERE end_reason = 'skipped' AND started_at >= ?1;",
        )
        .bind(since)
        .fetch_all(&self.pool)
        .await?;
        Ok(ids)
    }
}
