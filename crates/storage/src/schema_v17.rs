//! Migration v17: sound embeddings (`track_embeddings`).

use crate::{Database, StorageError};

impl Database {
    /// Migration v17: one sound embedding per track. `file_size` and `modified_time` are those
    /// of the analysed file, so a changed file is analysed again. A NULL embedding records a
    /// file that could not be decoded.
    pub(crate) async fn migrate_v17(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS track_embeddings (
                track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
                model TEXT NOT NULL,
                file_size INTEGER NOT NULL,
                modified_time INTEGER NOT NULL,
                embedding BLOB
            );
            "#,
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query("PRAGMA user_version = 17;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
