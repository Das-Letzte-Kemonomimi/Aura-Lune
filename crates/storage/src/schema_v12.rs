//! Migration v12: per-track release year (`tracks.year`).

use crate::{Database, StorageError};

impl Database {
    /// Migration v12: adds `tracks.year` so compilation and multi-year albums retain each
    /// track's release year instead of collapsing to one album-level integer.
    pub(crate) async fn migrate_v12(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let existing: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('tracks');")
                .fetch_all(&mut *tx)
                .await?;
        if !existing.iter().any(|c| c == "year") {
            sqlx::query("ALTER TABLE tracks ADD COLUMN year INTEGER;")
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query("PRAGMA user_version = 12;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
