//! Migration v19: playlist metadata (`description`, `updated_at`, `cover_path`, `pinned`).

use crate::{Database, StorageError};

impl Database {
    /// Migration v19: adds curator metadata columns to `playlists` and backfills `updated_at`
    /// from `created_at` so existing playlists preserve chronological ordering.
    pub(crate) async fn migrate_v19(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let existing: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('playlists');")
                .fetch_all(&mut *tx)
                .await?;
        for (col, ddl) in [
            ("description", "TEXT NOT NULL DEFAULT ''"),
            ("updated_at", "INTEGER NOT NULL DEFAULT 0"),
            ("cover_path", "TEXT"),
            ("pinned", "INTEGER NOT NULL DEFAULT 0"),
        ] {
            if !existing.iter().any(|c| c == col) {
                sqlx::query(sqlx::AssertSqlSafe(format!(
                    "ALTER TABLE playlists ADD COLUMN {col} {ddl};"
                )))
                .execute(&mut *tx)
                .await?;
            }
        }
        sqlx::query(
            r#"
            UPDATE playlists SET updated_at = created_at WHERE updated_at = 0;
            PRAGMA user_version = 19;
            "#,
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
