//! Library-wide figures, play-count milestones and the years that have data.

use super::dto::{MilestoneDto, MonthCountDto, RecapLibraryDto};
use crate::stats::forgotten_tracks;
use crate::StorageError;
use domain::recap_range::ResolvedRange;
use sqlx::SqliteConnection;

const FORGOTTEN_GEMS_LIMIT: i64 = 5;
const GROWTH_MONTHS: i64 = 36;
const MILESTONES: [i64; 5] = [100, 500, 1_000, 5_000, 10_000];

pub(super) async fn recap_library(
    conn: &mut SqliteConnection,
    now_secs: i64,
) -> Result<RecapLibraryDto, StorageError> {
    let (total_tracks, never_played, favorites, rated): (i64, i64, i64, i64) = sqlx::query_as(
        r#"
        SELECT COUNT(*),
               COALESCE(SUM(COALESCE(play_count, 0) = 0), 0),
               COALESCE(SUM(COALESCE(is_favorite, 0) = 1), 0),
               COALESCE(SUM(COALESCE(rating, 0) > 0), 0)
        FROM tracks;
        "#,
    )
    .fetch_one(&mut *conn)
    .await?;

    let mut growth: Vec<(String, i64)> = sqlx::query_as(
        r#"
        SELECT strftime('%Y-%m', added_at, 'unixepoch') AS month, COUNT(*)
        FROM tracks WHERE added_at > 0
        GROUP BY month ORDER BY month DESC LIMIT ?1;
        "#,
    )
    .bind(GROWTH_MONTHS)
    .fetch_all(&mut *conn)
    .await?;
    growth.reverse();

    Ok(RecapLibraryDto {
        total_tracks,
        never_played,
        favorites,
        rated,
        growth: growth
            .into_iter()
            .map(|(month, count)| MonthCountDto { month, count })
            .collect(),
        forgotten_gems: forgotten_tracks(conn, now_secs, FORGOTTEN_GEMS_LIMIT).await?,
    })
}

/// Lifetime counted plays that crossed 100, 500, 1000, 5000 or 10000 inside the range.
pub(super) async fn recap_milestones(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
) -> Result<Vec<MilestoneDto>, StorageError> {
    let rows: Vec<(i64, i64, String, String, i64)> = sqlx::query_as(
        r#"
        WITH numbered AS (
            SELECT track_id, started_at,
                   ROW_NUMBER() OVER (ORDER BY started_at, id) AS n
            FROM play_events WHERE counted = 1
        )
        SELECT n, t.id, t.title, t.artist, numbered.started_at
        FROM numbered JOIN tracks t ON t.id = numbered.track_id
        WHERE n IN (?3, ?4, ?5, ?6, ?7) AND numbered.started_at >= ?1 AND numbered.started_at < ?2
        ORDER BY n;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .bind(MILESTONES[0])
    .bind(MILESTONES[1])
    .bind(MILESTONES[2])
    .bind(MILESTONES[3])
    .bind(MILESTONES[4])
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(
            |(milestone, track_id, title, artist, reached_at)| MilestoneDto {
                milestone,
                track_id,
                title,
                artist,
                reached_at,
            },
        )
        .collect())
}

pub(super) async fn available_years(conn: &mut SqliteConnection) -> Result<Vec<i32>, StorageError> {
    let years: Vec<i64> = sqlx::query_scalar(
        r#"
        SELECT DISTINCT CAST(strftime('%Y', started_at + utc_offset_min * 60, 'unixepoch') AS INTEGER) AS year
        FROM play_events ORDER BY year DESC;
        "#,
    )
    .fetch_all(&mut *conn)
    .await?;
    Ok(years.into_iter().map(|y| y as i32).collect())
}
