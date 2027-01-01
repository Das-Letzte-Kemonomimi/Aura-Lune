//! When the user listens: hour of day, weekday, the weekday x hour heatmap and the daily series.

use super::dto::{HourWindowDto, RecapRhythmDto};
use super::totals::LOCAL_DAY;
use crate::StorageError;
use domain::recap_range::ResolvedRange;
use sqlx::SqliteConnection;

const HOUR_SECS: i64 = 3_600;
const DAY_SECS: i64 = 86_400;
/// Length of the busiest part of the day. One hour alone is mostly noise.
const PEAK_WINDOW_HOURS: usize = 3;

/// Weekday of a day number, Monday = 0 (1970-01-01 was a Thursday).
fn weekday_of(day_number: i64) -> usize {
    (day_number + 3).rem_euclid(7) as usize
}

/// Adds a play to the weekday x hour grid, split at every full hour it runs across.
fn add_play(heatmap: &mut [Vec<i64>], local_start: i64, listened_ms: i64) {
    let mut at = local_start;
    let mut left = listened_ms;
    while left > 0 {
        let until_next_hour = (HOUR_SECS - at.rem_euclid(HOUR_SECS)) * 1_000;
        let part = left.min(until_next_hour);
        let hour = (at.rem_euclid(DAY_SECS) / HOUR_SECS) as usize;
        heatmap[weekday_of(at.div_euclid(DAY_SECS))][hour] += part;
        left -= part;
        at += part / 1_000;
    }
}

/// The three hours in a row with the most listening, across midnight if need be. Between equal
/// windows the one with the busiest middle hour wins, then the earliest.
fn peak_window(by_hour: &[i64]) -> Option<HourWindowDto> {
    let at = |hour: usize| by_hour[hour % 24];
    let mut best: Option<((i64, i64), usize)> = None;
    for start in 0..24 {
        let sum: i64 = (0..PEAK_WINDOW_HOURS).map(|i| at(start + i)).sum();
        let score = (sum, at(start + PEAK_WINDOW_HOURS / 2));
        if sum > 0 && best.is_none_or(|(top, _)| score > top) {
            best = Some((score, start));
        }
    }
    best.map(|(_, start)| HourWindowDto {
        start: start as u32,
        end: ((start + PEAK_WINDOW_HOURS) % 24) as u32,
    })
}

/// The weekday with the most listening per occurrence: 30 days hold five of some weekdays and
/// four of others. The earliest wins a tie.
fn peak_weekday(by_weekday: &[i64], first_day: i64, last_day: i64) -> Option<u32> {
    let mut occurrences = [0_i64; 7];
    for day in first_day..=last_day {
        occurrences[weekday_of(day)] += 1;
    }
    let mut best: Option<(f64, usize)> = None;
    for (weekday, &ms) in by_weekday.iter().enumerate() {
        let average = ms as f64 / occurrences[weekday].max(1) as f64;
        if ms > 0 && best.is_none_or(|(top, _)| average > top) {
            best = Some((average, weekday));
        }
    }
    best.map(|(_, weekday)| weekday as u32)
}

pub(super) async fn recap_rhythm(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
    utc_offset_min: i32,
    listening_since: Option<i64>,
) -> Result<RecapRhythmDto, StorageError> {
    let plays: Vec<(i64, i64)> = sqlx::query_as(
        r#"
        SELECT started_at + utc_offset_min * 60, listened_ms
        FROM play_events
        WHERE started_at >= ?1 AND started_at < ?2;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_all(&mut *conn)
    .await?;

    let mut heatmap = vec![vec![0_i64; 24]; 7];
    for (local_start, ms) in plays {
        add_play(&mut heatmap, local_start, ms);
    }
    let by_weekday: Vec<i64> = heatmap.iter().map(|hours| hours.iter().sum()).collect();
    let by_hour: Vec<i64> = (0..24)
        .map(|hour| heatmap.iter().map(|hours| hours[hour]).sum())
        .collect();

    // Days before the first recorded play say nothing about the listener's week.
    let local_day = |secs: i64| (secs + i64::from(utc_offset_min) * 60).div_euclid(DAY_SECS);
    let first_day = local_day(range.from.max(listening_since.unwrap_or(range.from)));
    let last_day = local_day(range.to - 1);

    let daily_sql = format!(
        r#"
        SELECT date({LOCAL_DAY} * 86400, 'unixepoch') AS date, SUM(e.listened_ms) AS ms
        FROM play_events e
        WHERE e.started_at >= ?1 AND e.started_at < ?2
        GROUP BY date ORDER BY date;
        "#
    );
    let daily = sqlx::query_as(sqlx::AssertSqlSafe(daily_sql))
        .bind(range.from)
        .bind(range.to)
        .fetch_all(&mut *conn)
        .await?;

    Ok(RecapRhythmDto {
        peak_window: peak_window(&by_hour),
        peak_weekday: peak_weekday(&by_weekday, first_day, last_day),
        by_hour,
        by_weekday,
        heatmap,
        daily,
    })
}
