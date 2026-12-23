//! Listening habits: sessions, streaks, skips and completions, repeats and shuffle.

use super::dto::{LongestSessionDto, MostSkippedDto, OnRepeatDto, RecapHabitsDto};
use super::rhythm::day_label;
use super::totals::LOCAL_DAY;
use crate::StorageError;
use domain::recap_range::ResolvedRange;
use sqlx::SqliteConnection;

/// A gap longer than this between the end of one play and the start of the next opens a new session.
const SESSION_GAP_SECS: i64 = 30 * 60;

/// Longest run of consecutive days, and the run that ends on `last_day` (or the day before it).
fn streaks(days: &[i64], last_day: i64) -> (i64, i64) {
    let mut longest = 0;
    let mut run = 0;
    let mut previous: Option<i64> = None;
    for &day in days {
        run = if previous == Some(day - 1) {
            run + 1
        } else {
            1
        };
        longest = longest.max(run);
        previous = Some(day);
    }
    let current = match previous {
        Some(last) if last >= last_day - 1 => run,
        _ => 0,
    };
    (longest, current)
}

/// `(session_start, listened_ms)` for every session, in chronological order.
async fn sessions(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
) -> Result<Vec<(i64, i64)>, StorageError> {
    let rows = sqlx::query_as(
        r#"
        WITH ev AS (
            SELECT id, started_at AS s,
                   COALESCE(ended_at, started_at + listened_ms / 1000) AS e,
                   listened_ms
            FROM play_events
            WHERE started_at >= ?1 AND started_at < ?2 AND listened_ms > 0
        ), flagged AS (
            SELECT id, s, listened_ms,
                   CASE WHEN LAG(e) OVER (ORDER BY s, id) IS NULL
                          OR s - LAG(e) OVER (ORDER BY s, id) > ?3
                        THEN 1 ELSE 0 END AS opens
            FROM ev
        ), grouped AS (
            SELECT s, listened_ms, SUM(opens) OVER (ORDER BY s, id ROWS UNBOUNDED PRECEDING) AS sid
            FROM flagged
        )
        SELECT MIN(s), SUM(listened_ms) FROM grouped GROUP BY sid ORDER BY sid;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .bind(SESSION_GAP_SECS)
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows)
}

pub(super) async fn recap_habits(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
    utc_offset_min: i32,
) -> Result<RecapHabitsDto, StorageError> {
    let sessions = sessions(conn, range).await?;
    let session_count = sessions.len() as i64;
    let total_session_ms: i64 = sessions.iter().map(|&(_, ms)| ms).sum();
    let longest_session = sessions
        .iter()
        .max_by_key(|&&(_, ms)| ms)
        .map(|&(started_at, ms)| LongestSessionDto { ms, started_at });

    let days_sql = format!(
        "SELECT DISTINCT {LOCAL_DAY} AS day FROM play_events e \
         WHERE e.started_at >= ?1 AND e.started_at < ?2 ORDER BY day;"
    );
    let days: Vec<i64> = sqlx::query_scalar(sqlx::AssertSqlSafe(days_sql))
        .bind(range.from)
        .bind(range.to)
        .fetch_all(&mut *conn)
        .await?;
    let last_day = (range.to - 1 + i64::from(utc_offset_min) * 60).div_euclid(86_400);
    let (longest_streak_days, current_streak_days) = streaks(&days, last_day);

    // Only plays that ended deliberately say anything about skipping; interrupted and legacy
    // rows (no end information) stay out of the rates.
    let (completed, skipped, stopped): (i64, i64, i64) = sqlx::query_as(
        r#"
        SELECT COALESCE(SUM(end_reason = 'completed'), 0),
               COALESCE(SUM(end_reason = 'skipped'), 0),
               COALESCE(SUM(end_reason = 'stopped'), 0)
        FROM play_events
        WHERE started_at >= ?1 AND started_at < ?2;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_one(&mut *conn)
    .await?;
    let ended = (completed + skipped + stopped) as f64;
    let rate = |n: i64| if ended > 0.0 { n as f64 / ended } else { 0.0 };

    let most_skipped: Option<(i64, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT t.id, t.title, t.artist, COUNT(*) AS skips
        FROM play_events e JOIN tracks t ON t.id = e.track_id
        WHERE e.started_at >= ?1 AND e.started_at < ?2 AND e.end_reason = 'skipped'
        GROUP BY t.id ORDER BY skips DESC, t.id ASC LIMIT 1;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_optional(&mut *conn)
    .await?;

    let repeat_sql = format!(
        r#"
        SELECT t.id, t.title, t.artist, COUNT(*) AS plays, {LOCAL_DAY} AS day
        FROM play_events e JOIN tracks t ON t.id = e.track_id
        WHERE e.started_at >= ?1 AND e.started_at < ?2 AND e.counted = 1
        GROUP BY t.id, day ORDER BY plays DESC, day DESC, t.id ASC LIMIT 1;
        "#
    );
    let on_repeat: Option<(i64, String, String, i64, i64)> =
        sqlx::query_as(sqlx::AssertSqlSafe(repeat_sql))
            .bind(range.from)
            .bind(range.to)
            .fetch_optional(&mut *conn)
            .await?;

    let (listened_ms, shuffle_ms, first_play, last_play): (i64, i64, Option<i64>, Option<i64>) =
        sqlx::query_as(
            r#"
            SELECT COALESCE(SUM(listened_ms), 0),
                   COALESCE(SUM(CASE WHEN shuffle = 1 THEN listened_ms END), 0),
                   MIN(started_at), MAX(started_at)
            FROM play_events WHERE started_at >= ?1 AND started_at < ?2;
            "#,
        )
        .bind(range.from)
        .bind(range.to)
        .fetch_one(&mut *conn)
        .await?;

    Ok(RecapHabitsDto {
        sessions: session_count,
        avg_session_ms: if session_count > 0 {
            total_session_ms / session_count
        } else {
            0
        },
        longest_session,
        longest_streak_days,
        current_streak_days,
        skip_rate: rate(skipped),
        completion_rate: rate(completed),
        most_skipped_track: most_skipped.map(|(track_id, title, artist, skips)| MostSkippedDto {
            track_id,
            title,
            artist,
            skips,
        }),
        on_repeat: on_repeat.map(|(track_id, title, artist, plays, day)| OnRepeatDto {
            track_id,
            title,
            artist,
            plays,
            date: day_label(day),
        }),
        shuffle_share: if listened_ms > 0 {
            shuffle_ms as f64 / listened_ms as f64
        } else {
            0.0
        },
        first_play,
        last_play,
    })
}
