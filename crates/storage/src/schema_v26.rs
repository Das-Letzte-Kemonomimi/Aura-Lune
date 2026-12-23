//! Migration v26: remember tracks whose tempo or key could not be found.

use crate::{Database, StorageError};

impl Database {
    /// Migration v26: `tempo_key_attempts`. `file_size` and `modified_time` are those of the
    /// analysed file, so a changed file is analysed again.
    pub(crate) async fn migrate_v26(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS tempo_key_attempts (
                track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
                file_size INTEGER NOT NULL,
                modified_time INTEGER NOT NULL
            );",
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query("PRAGMA user_version = 26;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
