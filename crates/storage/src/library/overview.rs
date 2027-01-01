//! Narrow reads over the whole library: figures and slim rows instead of full track records.

use crate::{
    Database, LibraryComposition, LibraryFormatCount, MixCandidate, StorageError, TrackRecord,
};
use domain::youtube_url::video_id;

impl Database {
    /// Counts the tracks per file format, largest first.
    pub async fn library_composition(&self) -> Result<LibraryComposition, StorageError> {
        let formats: Vec<LibraryFormatCount> = sqlx::query_as(
            r#"
            SELECT UPPER(COALESCE(NULLIF(format, ''), 'OTHER')) AS format,
                   COUNT(*) AS count
            FROM tracks
            GROUP BY 1
            ORDER BY 2 DESC, 1;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(LibraryComposition {
            total_tracks: formats.iter().map(|format| format.count).sum(),
            formats,
        })
    }

    /// Lists the songs that were downloaded from YouTube and belong to no real album.
    pub async fn youtube_songs_without_album(&self) -> Result<Vec<TrackRecord>, StorageError> {
        let downloads = sqlx::query_as::<_, TrackRecord>(
            r#"
            SELECT t.*
            FROM tracks t
            LEFT JOIN albums a ON a.id = t.album_id
            WHERE t.source = 'ytdlp'
              AND t.source_url IS NOT NULL
              AND (a.id IS NULL OR TRIM(a.title) = 'Unknown Album' COLLATE NOCASE)
            ORDER BY t.artist, t.title, t.id;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;
        let is_from_youtube =
            |song: &TrackRecord| song.source_url.as_deref().and_then(video_id).is_some();
        Ok(downloads.into_iter().filter(is_from_youtube).collect())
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
