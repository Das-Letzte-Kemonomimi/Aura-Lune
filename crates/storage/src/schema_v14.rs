//! Migration v14: saved smart playlists (`smart_playlists`).

use crate::{Database, StorageError};

impl Database {
    /// Migration v14: smart playlists are stored as their name and their rules (JSON), not as a
    /// track list, so they follow the library.
    pub(crate) async fn migrate_v14(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS smart_playlists (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                rules_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
            );
            "#,
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query("PRAGMA user_version = 14;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
