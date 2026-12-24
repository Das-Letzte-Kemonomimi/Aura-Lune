//! Migration v29: restored data of songs that are not in the library yet.

use crate::{Database, StorageError};

impl Database {
    /// Migration v29: `pending_restores`, one row for each backup part and song. `identity_json`
    /// says which song is meant, `payload_json` what to give it once a scan finds it.
    pub(crate) async fn migrate_v29(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS pending_restores (
                part TEXT NOT NULL,
                identity_json TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (part, identity_json)
            );",
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query("PRAGMA user_version = 29;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
