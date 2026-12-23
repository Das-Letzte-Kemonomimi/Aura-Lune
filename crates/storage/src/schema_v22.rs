//! Migration v22: drop `listening_history`, replaced by `play_events` in v10.

use crate::schema::COPY_LISTENING_HISTORY_SQL;
use crate::{Database, StorageError};

impl Database {
    /// Migration v22: copies the `listening_history` rows `play_events` does not have yet, then
    /// drops the table (its indexes go with it).
    ///
    /// v10 already copied the table, but an app older than v10 opened on a newer database kept
    /// logging plays there, and v10 never runs again to pick them up.
    pub(crate) async fn migrate_v22(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let table_exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'listening_history');",
        )
        .fetch_one(&mut *tx)
        .await?;
        if table_exists {
            sqlx::query(COPY_LISTENING_HISTORY_SQL)
                .execute(&mut *tx)
                .await?;
            sqlx::query("DROP TABLE listening_history;")
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query("PRAGMA user_version = 22;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
