//! Recap totals: time, plays, distinct counts, novelty and the previous-period comparison.

use super::dto::{PeriodTotalsDto, RecapTotalsDto};
use crate::StorageError;
use domain::recap_range::ResolvedRange;
use sqlx::SqliteConnection;

/// Local calendar day number of an event, from its stored UTC offset.
pub(super) const LOCAL_DAY: &str = "((e.started_at + e.utc_offset_min * 60) / 86400)";

/// A history that starts this long before the range is a fair baseline for discoveries.
const BASELINE_SECS: i64 = 14 * 86_400;
/// How late into the previous period the history may start and still cover it.
const PREVIOUS_SLACK_SECS: i64 = 86_400;

/// Joins a track (`t`) to its canonical primary artist credits (`ar`).
pub(super) const PRIMARY_ARTIST_JOIN: &str = "LEFT JOIN track_artists ta ON ta.track_id = t.id AND ta.role = 'primary' \
     LEFT JOIN artists ar ON ar.id = ta.artist_id";

/// The canonical artist name, falling back to the raw tag for tracks without credits.
pub(super) const ARTIST_NAME: &str = "COALESCE(ar.name, t.artist)";

/// Aggregates for the half-open window `[from, to)`.
pub(super) async fn period_totals(
    conn: &mut SqliteConnection,
    from: i64,
    to: i64,
) -> Result<PeriodTotalsDto, StorageError> {
    let sql = format!(
        r#"
        SELECT COALESCE(SUM(e.listened_ms), 0),
               COALESCE(SUM(e.counted), 0),
               COUNT(DISTINCT CASE WHEN e.counted = 1 THEN e.track_id END),
               COUNT(DISTINCT CASE WHEN e.counted = 1 THEN t.album_id END),
               COUNT(DISTINCT {LOCAL_DAY})
        FROM play_events e
        JOIN tracks t ON t.id = e.track_id
        WHERE e.started_at >= ?1 AND e.started_at < ?2;
        "#
    );
    let (listened_ms, plays, distinct_tracks, distinct_albums, active_days): (
        i64,
        i64,
        i64,
        i64,
        i64,
    ) = sqlx::query_as(sqlx::AssertSqlSafe(sql))
        .bind(from)
        .bind(to)
        .fetch_one(&mut *conn)
        .await?;

    // Artists are counted by canonical primary credit (a separate query: the credit join may
    // give one event several rows, which must not inflate the sums above).
    let distinct_artists: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        r#"
        SELECT COUNT(DISTINCT {ARTIST_NAME})
        FROM play_events e
        JOIN tracks t ON t.id = e.track_id
        {PRIMARY_ARTIST_JOIN}
        WHERE e.counted = 1 AND e.started_at >= ?1 AND e.started_at < ?2;
        "#
    )))
    .bind(from)
    .bind(to)
    .fetch_one(&mut *conn)
    .await?;

    // "New" = the first-ever counted play lands in the window.
    let new_tracks: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*) FROM (
            SELECT MIN(started_at) AS first_at FROM play_events
            WHERE counted = 1 GROUP BY track_id
            HAVING first_at >= ?1 AND first_at < ?2
        );
        "#,
    )
    .bind(from)
    .bind(to)
    .fetch_one(&mut *conn)
    .await?;
    let new_artists: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        r#"
        SELECT COUNT(*) FROM (
            SELECT MIN(e.started_at) AS first_at
            FROM play_events e JOIN tracks t ON t.id = e.track_id
            {PRIMARY_ARTIST_JOIN}
            WHERE e.counted = 1 GROUP BY {ARTIST_NAME}
            HAVING first_at >= ?1 AND first_at < ?2
        );
        "#
    )))
    .bind(from)
    .bind(to)
    .fetch_one(&mut *conn)
    .await?;

    Ok(PeriodTotalsDto {
        listened_ms,
        plays,
        distinct_tracks,
        distinct_artists,
        distinct_albums,
        new_tracks,
        new_artists,
        active_days,
    })
}

pub(super) async fn recap_totals(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
) -> Result<RecapTotalsDto, StorageError> {
    let current = period_totals(conn, range.from, range.to).await?;
    let listening_since: Option<i64> =
        sqlx::query_scalar("SELECT MIN(started_at) FROM play_events;")
            .fetch_one(&mut *conn)
            .await?;

    let days_in_range = match (range.days, listening_since) {
        (Some(days), _) => days,
        // All time: from the first play to the end of the range.
        (None, Some(first)) => ((range.to - first).max(0) + 86_399) / 86_400,
        (None, None) => 0,
    };
    let avg_ms_per_active_day = if current.active_days > 0 {
        current.listened_ms / current.active_days
    } else {
        0
    };

    let starts_by = |limit: i64| listening_since.is_some_and(|since| since <= limit);
    let prev = if range.has_previous() && starts_by(range.prev_from + PREVIOUS_SLACK_SECS) {
        let totals = period_totals(conn, range.prev_from, range.prev_to).await?;
        (totals.listened_ms > 0).then_some(totals)
    } else {
        None
    };

    Ok(RecapTotalsDto {
        current,
        days_in_range,
        avg_ms_per_active_day,
        has_baseline: starts_by(range.from - BASELINE_SECS),
        prev,
        listening_since,
    })
}
