//! Migration v28: indexes for large libraries.

use crate::{Database, StorageError};

impl Database {
    /// Migration v28 changes indexes only:
    /// - two album indexes, one that holds everything the album list adds up and one in the running
    ///   order of an album. Together they replace `idx_tracks_album_id`;
    /// - one index for each sort that had none, on the expression the query sorts by;
    /// - the totals of the hi-res list;
    /// - the tracks of an artist, read from the index alone.
    pub(crate) async fn migrate_v28(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            DROP INDEX IF EXISTS idx_tracks_album_id;
            CREATE INDEX IF NOT EXISTS idx_tracks_album_stats
                ON tracks(album_id, duration_ms, year, format, bit_depth, sample_rate, play_count);
            CREATE INDEX IF NOT EXISTS idx_tracks_album_order
                ON tracks(album_id, COALESCE(disc_no, 1), COALESCE(track_no, 0), title COLLATE NOCASE);

            CREATE INDEX IF NOT EXISTS idx_tracks_bpm ON tracks(bpm DESC);
            CREATE INDEX IF NOT EXISTS idx_tracks_modified_time ON tracks(modified_time DESC);
            CREATE INDEX IF NOT EXISTS idx_tracks_file_size ON tracks(file_size DESC);
            CREATE INDEX IF NOT EXISTS idx_tracks_play_time
                ON tracks(COALESCE(total_play_time_ms, 0) DESC);

            CREATE INDEX IF NOT EXISTS idx_tracks_hires_totals ON tracks(duration_ms, file_size)
                WHERE bit_depth >= 24 OR sample_rate >= 88200;

            DROP INDEX IF EXISTS idx_track_artists_artist;
            CREATE INDEX idx_track_artists_artist ON track_artists(artist_id, role, track_id);

            PRAGMA user_version = 28;
            "#,
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
