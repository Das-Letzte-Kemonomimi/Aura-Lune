//! Migration v16: cached song credits (`track_credits`).

use crate::{Database, StorageError};

impl Database {
    /// Migration v16: one row of MusicBrainz credits per track. `title` and `artist` are the
    /// tags the lookup used, so an edited track is looked up again.
    pub(crate) async fn migrate_v16(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS track_credits (
                track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                credits_json TEXT NOT NULL,
                fetched_at INTEGER NOT NULL
            );
            "#,
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query("PRAGMA user_version = 16;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
