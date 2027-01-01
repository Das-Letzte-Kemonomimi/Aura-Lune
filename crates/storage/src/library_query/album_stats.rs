//! Albums with the totals of their tracks.

use crate::sql_helpers::MIXED_COVERS_SQL;
use crate::{AlbumRecord, Database, StorageError};
use domain::album_grouping::is_placeholder_album;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

/// Album row enriched with SQLite-aggregated track stats for paginated Album Grid rendering.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, FromRow)]
pub struct AlbumWithStatsRecord {
    #[serde(flatten)]
    #[sqlx(flatten)]
    pub album: AlbumRecord,
    pub track_count: i64,
    pub duration_ms: i64,
    pub min_year: Option<i64>,
    pub format: String,
    pub hi_res: bool,
    pub play_count: i64,
    pub heard_count: i64,
    /// Whether this only collects the songs without an album tag.
    #[sqlx(skip)]
    pub is_placeholder: bool,
    /// Whether its songs have different embedded pictures, so that each one shows its own.
    pub mixed_covers: bool,
}

impl Database {
    /// Lists every album with SQLite-aggregated track stats in a single query.
    pub async fn list_albums_with_stats(&self) -> Result<Vec<AlbumWithStatsRecord>, StorageError> {
        let mut albums: Vec<AlbumWithStatsRecord> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
            r#"
            SELECT
                a.*,
                COUNT(t.id) AS track_count,
                COALESCE(SUM(t.duration_ms), 0) AS duration_ms,
                MIN(CASE WHEN t.year > 0 THEN t.year END) AS min_year,
                COALESCE(MAX(t.format), '') AS format,
                COALESCE(MAX(t.bit_depth >= 24 OR t.sample_rate >= 88200), 0) AS hi_res,
                COALESCE(SUM(t.play_count), 0) AS play_count,
                COUNT(CASE WHEN t.play_count > 0 THEN 1 END) AS heard_count,
                {MIXED_COVERS_SQL} AS mixed_covers
            FROM albums a
            LEFT JOIN tracks t ON t.album_id = a.id
            GROUP BY a.id
            ORDER BY a.album_artist COLLATE NOCASE, a.year, a.title COLLATE NOCASE;
            "#
        )))
        .fetch_all(&self.pool)
        .await?;
        for record in &mut albums {
            record.is_placeholder = is_placeholder_album(&record.album.title);
        }
        Ok(albums)
    }
}
