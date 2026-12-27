//! Migration v31: which embedded picture a track has.

use crate::{Database, StorageError};

impl Database {
    /// Migration v31: `tracks.cover_hash`, filled when the tags are read again, and an index that
    /// finds the smallest and the largest hash of an album at once: when they differ, its songs
    /// have different pictures.
    ///
    /// The column is there already after going back a version and updating again. The older release
    /// saves changed files without it, so all pictures are read again.
    pub(crate) async fn migrate_v31(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let existing: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('tracks');")
                .fetch_all(&mut *tx)
                .await?;
        if !existing.iter().any(|column| column == "cover_hash") {
            sqlx::query("ALTER TABLE tracks ADD COLUMN cover_hash TEXT;")
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query("UPDATE tracks SET tag_version = 4 WHERE tag_version > 4;")
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query(
            r#"
            CREATE INDEX IF NOT EXISTS idx_tracks_album_cover_hash ON tracks(album_id, cover_hash);
            PRAGMA user_version = 31;
            "#,
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
