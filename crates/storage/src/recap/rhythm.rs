//! When the user listens: hour of day, weekday, the weekday x hour heatmap and the daily series.

use super::dto::{DailyDto, RecapRhythmDto};
use super::totals::LOCAL_DAY;
use crate::StorageError;
use domain::recap_range::{local_date, ResolvedRange};
use sqlx::SqliteConnection;

/// `YYYY-MM-DD` for a local day number (days since 1970-01-01).
pub(super) fn day_label(day_number: i64) -> String {
    let (year, month, day) = local_date(day_number * 86_400, 0);
    format!("{year:04}-{month:02}-{day:02}")
}

/// Index of the largest value; the earliest wins a tie. `None` when everything is zero.
fn peak(values: &[i64]) -> Option<u32> {
    let (index, max) =
        values.iter().enumerate().fold(
            (0, 0),
            |best, (i, &v)| if v > best.1 { (i, v) } else { best },
        );
    (max > 0).then_some(index as u32)
}

pub(super) async fn recap_rhythm(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
) -> Result<RecapRhythmDto, StorageError> {
    let cells: Vec<(i64, i64, i64)> = sqlx::query_as(
        r#"
        SELECT CAST(strftime('%w', e.started_at + e.utc_offset_min * 60, 'unixepoch') AS INTEGER),
               CAST(strftime('%H', e.started_at + e.utc_offset_min * 60, 'unixepoch') AS INTEGER),
               SUM(e.listened_ms)
        FROM play_events e
        WHERE e.started_at >= ?1 AND e.started_at < ?2
        GROUP BY 1, 2;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_all(&mut *conn)
    .await?;

    let mut heatmap = vec![vec![0_i64; 24]; 7];
    let mut by_hour = vec![0_i64; 24];
    let mut by_weekday = vec![0_i64; 7];
    for (sqlite_weekday, hour, ms) in cells {
        // SQLite counts Sunday as 0; the DTO is Monday first.
        let weekday = ((sqlite_weekday + 6) % 7) as usize;
        let hour = hour.clamp(0, 23) as usize;
        heatmap[weekday][hour] += ms;
        by_hour[hour] += ms;
        by_weekday[weekday] += ms;
    }

    let daily_sql = format!(
        r#"
        SELECT {LOCAL_DAY} AS day, SUM(e.listened_ms)
        FROM play_events e
        WHERE e.started_at >= ?1 AND e.started_at < ?2
        GROUP BY day ORDER BY day;
        "#
    );
    let daily_rows: Vec<(i64, i64)> = sqlx::query_as(sqlx::AssertSqlSafe(daily_sql))
        .bind(range.from)
        .bind(range.to)
        .fetch_all(&mut *conn)
        .await?;
    let daily = daily_rows
        .into_iter()
        .map(|(day, ms)| DailyDto {
            date: day_label(day),
            ms,
        })
        .collect();

    Ok(RecapRhythmDto {
        peak_hour: peak(&by_hour),
        peak_weekday: peak(&by_weekday),
        by_hour,
        by_weekday,
        heatmap,
        daily,
    })
}
