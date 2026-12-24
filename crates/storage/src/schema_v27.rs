//! Migration v27: artists the listener merged by hand.

use crate::{Database, StorageError};

impl Database {
    /// Migration v27: `artist_aliases`. It holds names, not ids or match keys, so a merge
    /// survives rescans and changes to the grouping rules.
    pub(crate) async fn migrate_v27(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS artist_aliases (
                alias_name TEXT PRIMARY KEY,
                target_name TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );",
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query("PRAGMA user_version = 27;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
