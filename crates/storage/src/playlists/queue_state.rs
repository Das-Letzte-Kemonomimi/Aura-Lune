//! The play queue, saved so that it survives a restart.

use super::*;

impl Database {
    /// Stores the current playback queue state (items + cursor) and clears any stale cursor overlay.
    pub async fn save_queue_state(
        &self,
        queue: &domain::PlaybackQueue,
    ) -> Result<(), StorageError> {
        let queue_json = serde_json::to_string(queue)?;
        let now = unix_now_secs();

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
        let now = unix_now_secs();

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
            if let Ok(Some(cursor_str)) = r.try_get::<Option<String>, _>("cursor_json")
                && !cursor_str.is_empty()
            {
                let cursor: QueueCursorState = serde_json::from_str(&cursor_str)?;
                q.current_index = cursor.current_index;
                q.loop_mode = cursor.loop_mode;
                q.shuffle = cursor.shuffle;
                q.shuffle_cursor = cursor.shuffle_cursor;
                q.vacated_slot = cursor.vacated_slot;
            }
            Ok(Some(q))
        } else {
            Ok(None)
        }
    }
}
