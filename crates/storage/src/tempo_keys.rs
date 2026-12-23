//! Tempo and key of library tracks: which are still unknown, and the results of looking.

use crate::{Database, StorageError};

/// Whether a tempo and a key are known for `t`, from its tags, the key/BPM tool or the chord
/// analysis `c`: the places the statistics read.
const KNOWN: &str = "(COALESCE(NULLIF(t.bpm, 0), c.bpm, 0) > 0 \
     AND COALESCE(NULLIF(TRIM(t.initial_key), ''), c.camelot, '') != '')";
const TRACKS: &str = "tracks t \
     LEFT JOIN track_chords c ON c.track_id = t.id \
     LEFT JOIN tempo_key_attempts a ON a.track_id = t.id \
         AND a.file_size = t.file_size AND a.modified_time = t.modified_time";

/// A track with an unknown tempo or key.
#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct PendingTempoKey {
    pub id: i64,
    pub path: String,
    pub file_size: i64,
    pub modified_time: i64,
}

/// How far the tempo and key analysis has got.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, sqlx::FromRow)]
pub struct TempoKeyCounts {
    /// Tracks whose tempo and key are both known.
    pub analysed: i64,
    /// Tracks where at least one of them could not be found.
    pub unclear: i64,
    /// Tracks in the library.
    pub total: i64,
}

impl Database {
    /// Every track whose tempo or key is unknown and was not looked for in its current form,
    /// most played first.
    pub async fn pending_tempo_keys(&self) -> Result<Vec<PendingTempoKey>, StorageError> {
        let rows = sqlx::query_as::<_, PendingTempoKey>(sqlx::AssertSqlSafe(format!(
            "SELECT t.id, t.path, t.file_size, t.modified_time FROM {TRACKS}
             LEFT JOIN (
                 SELECT track_id, COUNT(*) AS plays FROM play_events
                 WHERE counted = 1 GROUP BY track_id
             ) p ON p.track_id = t.id
             WHERE NOT {KNOWN} AND a.track_id IS NULL
             GROUP BY t.id
             ORDER BY COALESCE(p.plays, 0) DESC, t.id;"
        )))
        .fetch_all(&self.pool)
        .await?;
        Ok(rows)
    }

    /// Stores what was found for `track`; `None` is a value that could not be found. Values the
    /// track already has, from its tags or set by the listener, are never replaced.
    pub async fn save_tempo_key(
        &self,
        track: &PendingTempoKey,
        bpm: Option<f64>,
        key_name: Option<&str>,
    ) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "UPDATE tracks SET
                bpm = COALESCE(NULLIF(bpm, 0), ?2),
                initial_key = COALESCE(NULLIF(TRIM(initial_key), ''), ?3)
             WHERE id = ?1;",
        )
        .bind(track.id)
        .bind(bpm)
        .bind(key_name)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT OR REPLACE INTO tempo_key_attempts (track_id, file_size, modified_time)
             SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM tracks WHERE id = ?1);",
        )
        .bind(track.id)
        .bind(track.file_size)
        .bind(track.modified_time)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Counts tracks with a known tempo and key, those where they are unclear, and all tracks.
    pub async fn tempo_key_counts(&self) -> Result<TempoKeyCounts, StorageError> {
        let counts = sqlx::query_as::<_, TempoKeyCounts>(sqlx::AssertSqlSafe(format!(
            "SELECT
                COUNT(DISTINCT CASE WHEN {KNOWN} THEN t.id END) AS analysed,
                COUNT(DISTINCT CASE WHEN NOT {KNOWN} AND a.track_id IS NOT NULL THEN t.id END) AS unclear,
                COUNT(DISTINCT t.id) AS total
             FROM {TRACKS};"
        )))
        .fetch_one(&self.pool)
        .await?;
        Ok(counts)
    }
}
