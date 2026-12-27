//! Albums with the totals of their tracks.

use crate::sql_helpers::MIXED_COVERS_SQL;
use crate::{AlbumRecord, Database, StorageError};
use domain::album_grouping::is_placeholder_album;
use serde::{Deserialize, Serialize};
use sqlx::Row;

/// Album row enriched with SQLite-aggregated track stats for paginated Album Grid rendering.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AlbumWithStatsRecord {
    #[serde(flatten)]
    pub album: AlbumRecord,
    pub track_count: i64,
    pub duration_ms: i64,
    pub min_year: Option<i64>,
    pub format: String,
    pub hi_res: bool,
    pub play_count: i64,
    pub heard_count: i64,
    /// Whether this only collects the songs without an album tag.
    pub is_placeholder: bool,
    /// Whether its songs have different embedded pictures, so that each one shows its own.
    pub mixed_covers: bool,
}

impl Database {
    /// Lists every album with SQLite-aggregated track stats in a single query.
    pub async fn list_albums_with_stats(&self) -> Result<Vec<AlbumWithStatsRecord>, StorageError> {
        let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
            r#"
            SELECT
                a.id, a.title, a.album_artist, a.year, a.cover_path, a.release_mbid, a.remote_cover_url,
                COUNT(t.id) AS track_count,
                COALESCE(SUM(t.duration_ms), 0) AS duration_ms,
                MIN(CASE WHEN t.year IS NOT NULL AND t.year > 0 THEN t.year END) AS min_year,
                COALESCE(MAX(t.format), '') AS format,
                MAX(CASE WHEN COALESCE(t.bit_depth, 0) >= 24 OR COALESCE(t.sample_rate, 0) >= 88200 THEN 1 ELSE 0 END) AS hi_res,
                COALESCE(SUM(COALESCE(t.play_count, 0)), 0) AS play_count,
                SUM(CASE WHEN COALESCE(t.play_count, 0) > 0 THEN 1 ELSE 0 END) AS heard_count,
                {MIXED_COVERS_SQL} AS mixed_covers
            FROM albums a
            LEFT JOIN tracks t ON t.album_id = a.id
            GROUP BY a.id
            ORDER BY a.album_artist COLLATE NOCASE, a.year, a.title COLLATE NOCASE;
            "#
        )))
        .fetch_all(&self.pool)
        .await?;

        Ok(rows
            .into_iter()
            .map(|r| AlbumWithStatsRecord {
                is_placeholder: is_placeholder_album(r.get("title")),
                mixed_covers: r.get("mixed_covers"),
                album: AlbumRecord {
                    id: r.get("id"),
                    title: r.get("title"),
                    album_artist: r.get("album_artist"),
                    year: r.get("year"),
                    cover_path: r.get("cover_path"),
                    release_mbid: r.get("release_mbid"),
                    remote_cover_url: r.get("remote_cover_url"),
                },
                track_count: r.get("track_count"),
                duration_ms: r.get("duration_ms"),
                min_year: r.get("min_year"),
                format: r.get("format"),
                hi_res: r.get::<i64, _>("hi_res") != 0,
                play_count: r.get("play_count"),
                heard_count: r.get("heard_count"),
            })
            .collect())
    }
}
