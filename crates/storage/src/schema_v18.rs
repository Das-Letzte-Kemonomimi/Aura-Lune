//! Migration v18: download/origin markers (`tracks.source`, `tracks.source_url`).

use crate::{Database, StorageError};

impl Database {
    /// Migration v18: adds `tracks.source` (NULL for local files, `'ytdlp'` for yt-dlp
    /// downloads) and `tracks.source_url`, plus an index on `tracks.source`.
    pub(crate) async fn migrate_v18(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let existing: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('tracks');")
                .fetch_all(&mut *tx)
                .await?;
        for (col, ddl) in [("source", "TEXT"), ("source_url", "TEXT")] {
            if !existing.iter().any(|c| c == col) {
                sqlx::query(sqlx::AssertSqlSafe(format!(
                    "ALTER TABLE tracks ADD COLUMN {col} {ddl};"
                )))
                .execute(&mut *tx)
                .await?;
            }
        }
        sqlx::query(
            r#"
            CREATE INDEX IF NOT EXISTS idx_tracks_source ON tracks(source);
            PRAGMA user_version = 18;
            "#,
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
