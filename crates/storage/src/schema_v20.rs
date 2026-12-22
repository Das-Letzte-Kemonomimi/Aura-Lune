//! Migration v20: sort and filter indexes on `tracks` for SQLite-backed library pagination.

use crate::{Database, StorageError};

impl Database {
    /// Migration v20: adds indexes supporting fast sorting, smart filters, and pagination on
    /// large (50k+) libraries.
    pub(crate) async fn migrate_v20(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            CREATE INDEX IF NOT EXISTS idx_tracks_title_nocase
                ON tracks(title COLLATE NOCASE);
            CREATE INDEX IF NOT EXISTS idx_tracks_artist_nocase
                ON tracks(artist COLLATE NOCASE, album_id, track_no, title);
            CREATE INDEX IF NOT EXISTS idx_tracks_play_count
                ON tracks(play_count DESC);
            CREATE INDEX IF NOT EXISTS idx_tracks_last_played
                ON tracks(last_played_at DESC);
            CREATE INDEX IF NOT EXISTS idx_tracks_added_at
                ON tracks(added_at DESC);
            CREATE INDEX IF NOT EXISTS idx_tracks_favorite_only
                ON tracks(is_favorite) WHERE is_favorite = 1;
            CREATE INDEX IF NOT EXISTS idx_tracks_rating
                ON tracks(rating DESC);
            CREATE INDEX IF NOT EXISTS idx_tracks_format
                ON tracks(format);
            PRAGMA user_version = 20;
            "#,
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
