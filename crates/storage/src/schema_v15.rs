//! Migration v15: composers (`tracks.composer`).

use crate::{Database, StorageError};

impl Database {
    /// Migration v15: adds `tracks.composer`. The scanner fills it for existing rows because
    /// their `tag_version` is now outdated.
    pub(crate) async fn migrate_v15(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let existing: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('tracks');")
                .fetch_all(&mut *tx)
                .await?;
        if !existing.iter().any(|c| c == "composer") {
            sqlx::query("ALTER TABLE tracks ADD COLUMN composer TEXT;")
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query("PRAGMA user_version = 15;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
