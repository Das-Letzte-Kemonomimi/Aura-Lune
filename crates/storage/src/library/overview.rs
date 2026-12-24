//! Narrow reads over the whole library: figures and slim rows instead of full track records.

use crate::{Database, LibraryComposition, LibraryFormatCount, MixCandidate, StorageError};
use sqlx::Row;

impl Database {
    /// Counts the tracks per file format, largest first.
    pub async fn library_composition(&self) -> Result<LibraryComposition, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT UPPER(COALESCE(NULLIF(format, ''), 'OTHER')) AS name,
                   COUNT(*) AS track_count
            FROM tracks
            GROUP BY name
            ORDER BY track_count DESC, name;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        let mut composition = LibraryComposition::default();
        for row in rows {
            let count: i64 = row.get("track_count");
            composition.total_tracks += count;
            composition.formats.push(LibraryFormatCount {
                format: row.get("name"),
                count,
            });
        }
        Ok(composition)
    }

    /// Lists the tracks harmonic mixing can rank: those with a known tempo or key.
    pub async fn list_mix_candidates(&self) -> Result<Vec<MixCandidate>, StorageError> {
        let candidates = sqlx::query_as::<_, MixCandidate>(
            r#"
            SELECT id, title, artist, album_id, bpm, initial_key
            FROM tracks
            WHERE bpm > 0 OR COALESCE(initial_key, '') != ''
            ORDER BY artist COLLATE NOCASE, title COLLATE NOCASE, id;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(candidates)
    }
}
