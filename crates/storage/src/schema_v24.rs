//! Migration v24: remember Discord cover lookups that are not saved with their album.

use crate::{Database, StorageError};

impl Database {
    /// Migration v24: adds `discord_cover_lookups`, so approximate matches and misses survive a
    /// restart until they expire.
    pub(crate) async fn migrate_v24(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS discord_cover_lookups (
                cache_key TEXT PRIMARY KEY,
                album_id INTEGER REFERENCES albums(id) ON DELETE CASCADE,
                url TEXT,
                expires_at INTEGER NOT NULL
            );",
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_discord_cover_lookups_album
             ON discord_cover_lookups(album_id);",
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query("PRAGMA user_version = 24;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
