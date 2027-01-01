//! Listening habits: sessions, streaks, skips and completions, repeats and shuffle.

use super::dto::{LongestSessionDto, RecapHabitsDto};
use super::share;
use super::totals::LOCAL_DAY;
use crate::StorageError;
use domain::recap_range::ResolvedRange;
use sqlx::SqliteConnection;
use std::collections::HashSet;

/// A gap longer than this between the end of one play and the start of the next opens a new session.
const SESSION_GAP_SECS: i64 = 30 * 60;

/// Shorter sessions are a quick check of a track, not listening.
const MIN_SESSION_MS: i64 = 60_000;
/// Different tracks of one album in a row that make it album listening.
const ALBUM_RUN_TRACKS: usize = 3;

/// Lengths of the runs of consecutive days.
fn streaks(days: &[i64]) -> impl Iterator<Item = i64> {
    days.chunk_by(|a, b| a + 1 == *b)
        .map(|run| run.len() as i64)
}

/// Median of an ascending list; 0 when it is empty.
fn median(sorted: &[i64]) -> i64 {
    let Some(last) = sorted.len().checked_sub(1) else {
        return 0;
    };
    (sorted[last / 2] + sorted[sorted.len() / 2]) / 2
}

/// Local days with listening in `[from, to)`, ascending.
async fn listening_days(
    conn: &mut SqliteConnection,
    from: i64,
    to: i64,
) -> Result<Vec<i64>, StorageError> {
    let sql = format!(
        "SELECT DISTINCT {LOCAL_DAY} AS day FROM play_events e \
         WHERE e.started_at >= ?1 AND e.started_at < ?2 ORDER BY day;"
    );
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
        .bind(from)
        .bind(to)
        .fetch_all(&mut *conn)
        .await?)
}

/// Share of counted listening time spent playing an album: at least `ALBUM_RUN_TRACKS` different
/// tracks of it with nothing else in between.
async fn album_share(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
) -> Result<f64, StorageError> {
    let plays: Vec<(Option<i64>, i64, i64)> = sqlx::query_as(
        r#"
        SELECT t.album_id, e.track_id, e.listened_ms
        FROM play_events e JOIN tracks t ON t.id = e.track_id
        WHERE e.started_at >= ?1 AND e.started_at < ?2 AND e.counted = 1
        ORDER BY e.started_at, e.id;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_all(&mut *conn)
    .await?;

    let total_ms: i64 = plays.iter().map(|&(_, _, ms)| ms).sum();
    let album_ms: i64 = plays
        .chunk_by(|a, b| a.0.is_some() && a.0 == b.0)
        .filter(|run| {
            let tracks: HashSet<i64> = run.iter().map(|&(_, track_id, _)| track_id).collect();
            tracks.len() >= ALBUM_RUN_TRACKS
        })
        .flatten()
        .map(|&(_, _, ms)| ms)
        .sum();
    Ok(share(album_ms, total_ms))
}

/// Every session, in chronological order.
async fn sessions(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
) -> Result<Vec<LongestSessionDto>, StorageError> {
    Ok(sqlx::query_as(
        r#"
        WITH ev AS (
            SELECT id, started_at AS s,
                   -- A track left paused for hours does not hold its session open.
                   MIN(COALESCE(ended_at, started_at + listened_ms / 1000),
                       started_at + listened_ms / 1000 + ?3) AS e,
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
        SELECT MIN(s) AS started_at, SUM(listened_ms) AS ms FROM grouped GROUP BY sid ORDER BY sid;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .bind(SESSION_GAP_SECS)
    .fetch_all(&mut *conn)
    .await?)
}

pub(super) async fn recap_habits(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
    utc_offset_min: i32,
    now_secs: i64,
) -> Result<RecapHabitsDto, StorageError> {
    let sessions = sessions(conn, range).await?;
    let mut lengths: Vec<i64> = sessions.iter().map(|session| session.ms).collect();
    lengths.sort_unstable();
    let real = lengths.partition_point(|&ms| ms < MIN_SESSION_MS);
    if real < lengths.len() {
        lengths.drain(..real);
    }
    let longest_session = sessions.into_iter().max_by_key(|session| session.ms);

    let today = (now_secs + i64::from(utc_offset_min) * 60).div_euclid(86_400);
    let days = listening_days(conn, range.from, range.to).await?;
    let longest_streak_days = streaks(&days).max().unwrap_or(0);
    // The current streak is about today, so a short or past range must not cut it off.
    let all_days = listening_days(conn, 0, now_secs + 1).await?;
    let is_alive = all_days.last().is_some_and(|last| *last >= today - 1);
    let current_streak_days = streaks(&all_days).last().filter(|_| is_alive).unwrap_or(0);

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
    let ended = completed + skipped + stopped;

    // One skip is an accident; the track has to be skipped at least as often as it is played.
    let most_skipped_track = sqlx::query_as(
        r#"
        SELECT t.id AS track_id, t.title, t.artist, SUM(e.end_reason = 'skipped') AS skips
        FROM play_events e JOIN tracks t ON t.id = e.track_id
        WHERE e.started_at >= ?1 AND e.started_at < ?2
          AND e.end_reason IN ('completed', 'skipped', 'stopped')
        GROUP BY t.id HAVING skips >= 2 AND skips * 2 >= COUNT(*)
        ORDER BY skips DESC, t.id ASC LIMIT 1;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_optional(&mut *conn)
    .await?;

    let repeat_sql = format!(
        r#"
        SELECT t.id AS track_id, t.title, t.artist, COUNT(*) AS plays,
               date({LOCAL_DAY} * 86400, 'unixepoch') AS date
        FROM play_events e JOIN tracks t ON t.id = e.track_id
        WHERE e.started_at >= ?1 AND e.started_at < ?2 AND e.counted = 1
        GROUP BY t.id, date ORDER BY plays DESC, date DESC, t.id ASC LIMIT 1;
        "#
    );
    let on_repeat = sqlx::query_as(sqlx::AssertSqlSafe(repeat_sql))
        .bind(range.from)
        .bind(range.to)
        .fetch_optional(&mut *conn)
        .await?;

    // The oldest history does not say whether shuffle was on.
    let (tracked_ms, shuffle_ms, first_play, last_play): (i64, i64, Option<i64>, Option<i64>) =
        sqlx::query_as(
            r#"
            SELECT COALESCE(SUM(CASE WHEN end_reason IS NOT 'legacy' THEN listened_ms END), 0),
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
        sessions: lengths.len() as i64,
        typical_session_ms: median(&lengths),
        longest_session,
        longest_streak_days,
        current_streak_days,
        skip_rate: share(skipped, ended),
        completion_rate: share(completed, ended),
        most_skipped_track,
        on_repeat,
        shuffle_share: share(shuffle_ms, tracked_ms),
        album_share: album_share(conn, range).await?,
        first_play,
        last_play,
    })
}
