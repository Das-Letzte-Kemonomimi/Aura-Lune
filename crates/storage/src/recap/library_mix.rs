//! Library-wide figures, play-count milestones and the years that have data.

use super::dto::{MilestoneDto, MonthCountDto, RecapLibraryDto};
use super::{month_label, month_number};
use crate::{StorageError, TrackRecord};
use domain::recap_range::ResolvedRange;
use sqlx::SqliteConnection;
use std::collections::HashMap;

const GROWTH_MONTHS: i64 = 36;
const MILESTONES: [i64; 5] = [100, 500, 1_000, 5_000, 10_000];

/// Every month from the first one with an added track (at most `GROWTH_MONTHS` back) to the
/// current one, so a month without additions shows as zero instead of vanishing.
fn fill_months(added: &HashMap<i64, i64>, current: i64) -> Vec<MonthCountDto> {
    let Some(&first) = added.keys().min() else {
        return Vec::new();
    };
    (first.max(current - GROWTH_MONTHS + 1)..=current)
        .map(|index| MonthCountDto {
            month: month_label(index),
            count: added.get(&index).copied().unwrap_or(0),
        })
        .collect()
}

/// Tracks played at least three times, but not in the last 30 days.
async fn forgotten_gems(
    conn: &mut SqliteConnection,
    now_secs: i64,
) -> Result<Vec<TrackRecord>, StorageError> {
    Ok(sqlx::query_as(
        "SELECT * FROM tracks
         WHERE play_count >= 3 AND (last_played_at IS NULL OR last_played_at <= ?1)
         ORDER BY play_count DESC, last_played_at LIMIT 5;",
    )
    .bind(now_secs - 30 * 24 * 60 * 60)
    .fetch_all(conn)
    .await?)
}

pub(super) async fn recap_library(
    conn: &mut SqliteConnection,
    now_secs: i64,
    utc_offset_min: i32,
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

    // Months are numbered `year * 12 + month - 1`.
    let added: HashMap<i64, i64> = sqlx::query_as(
        r#"
        SELECT CAST(strftime('%Y', added_at, 'unixepoch') AS INTEGER) * 12
               + CAST(strftime('%m', added_at, 'unixepoch') AS INTEGER) - 1 AS month,
               COUNT(*)
        FROM tracks WHERE added_at > 0 GROUP BY month;
        "#,
    )
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .collect();

    Ok(RecapLibraryDto {
        total_tracks,
        never_played,
        favorites,
        rated,
        growth: fill_months(&added, month_number(now_secs, utc_offset_min)),
        forgotten_gems: forgotten_gems(conn, now_secs).await?,
    })
}

/// Lifetime counted plays that crossed 100, 500, 1000, 5000 or 10000 inside the range.
pub(super) async fn recap_milestones(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
) -> Result<Vec<MilestoneDto>, StorageError> {
    let (before, by_end): (i64, i64) = sqlx::query_as(
        "SELECT COALESCE(SUM(started_at < ?1), 0), COUNT(*) FROM play_events
         WHERE counted = 1 AND started_at < ?2;",
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_one(&mut *conn)
    .await?;

    let mut reached = Vec::new();
    for milestone in MILESTONES {
        if milestone <= before || milestone > by_end {
            continue;
        }
        let (track_id, title, artist, reached_at) = sqlx::query_as(
            r#"
            SELECT t.id, t.title, t.artist, e.started_at
            FROM (SELECT track_id, started_at FROM play_events
                  WHERE counted = 1 AND started_at >= ?1
                  ORDER BY started_at, id LIMIT 1 OFFSET ?2) e
            JOIN tracks t ON t.id = e.track_id;
            "#,
        )
        .bind(range.from)
        .bind(milestone - before - 1)
        .fetch_one(&mut *conn)
        .await?;
        reached.push(MilestoneDto {
            milestone,
            track_id,
            title,
            artist,
            reached_at,
        });
    }
    Ok(reached)
}

pub(super) async fn available_years(conn: &mut SqliteConnection) -> Result<Vec<i32>, StorageError> {
    Ok(sqlx::query_scalar(
        r#"
        SELECT DISTINCT CAST(strftime('%Y', started_at + utc_offset_min * 60, 'unixepoch') AS INTEGER) AS year
        FROM play_events ORDER BY year DESC;
        "#,
    )
    .fetch_all(&mut *conn)
    .await?)
}
