//! Migration v30: which online items a track came from.

use crate::{Database, StorageError};

impl Database {
    /// Migration v30: `track_origins`, the ids under which an online service knows a track, filled
    /// for the YouTube downloads from `tracks.source_url`.
    ///
    /// An address with a list, or one that several tracks share, was stored for every song of a
    /// download and names none of them.
    pub(crate) async fn migrate_v30(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS track_origins (
                provider_id TEXT NOT NULL,
                scope TEXT NOT NULL DEFAULT '',
                external_id TEXT NOT NULL,
                track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
                PRIMARY KEY (provider_id, scope, external_id, track_id)
            ) WITHOUT ROWID;
            CREATE INDEX IF NOT EXISTS idx_track_origins_track ON track_origins(track_id);
            "#,
        )
        .execute(&mut *tx)
        .await?;

        let downloads: Vec<(i64, String)> = sqlx::query_as(
            "SELECT MIN(id), source_url FROM tracks
             WHERE source = 'ytdlp' AND source_url IS NOT NULL
             GROUP BY source_url HAVING COUNT(*) = 1;",
        )
        .fetch_all(&mut *tx)
        .await?;
        for (track_id, address) in downloads {
            let Some(video_id) = domain::youtube_url::video_id(&address) else {
                continue;
            };
            sqlx::query(
                "INSERT OR IGNORE INTO track_origins (provider_id, scope, external_id, track_id)
                 VALUES ('youtube', '', ?1, ?2);",
            )
            .bind(video_id)
            .bind(track_id)
            .execute(&mut *tx)
            .await?;
        }

        sqlx::query("PRAGMA user_version = 30;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
