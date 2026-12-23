//! Per-track listening statistics for the track statistics dialog.

use super::dto::{DailyDto, MonthCountDto, TrackListeningStatsDto};
use super::rhythm::day_label;
use super::totals::LOCAL_DAY;
use crate::{Database, StorageError};
use domain::recap_range::local_date;

const MONTHS_SHOWN: usize = 12;

/// The `(year, month)` pairs of the last 12 months ending at the month of `now_secs`, oldest first.
fn last_months(now_secs: i64, utc_offset_min: i32) -> Vec<(i32, u32)> {
    let (year, month, _) = local_date(now_secs, utc_offset_min);
    let current = year * 12 + month as i32 - 1;
    (0..MONTHS_SHOWN as i32)
        .rev()
        .map(|back| {
            let index = current - back;
            (index.div_euclid(12), index.rem_euclid(12) as u32 + 1)
        })
        .collect()
}

impl Database {
    /// Listening statistics of one track: first/last play, counted plays, skips, completion rate,
    /// plays for each of the last 12 months and the day with the most listening.
    pub async fn get_track_listening_stats(
        &self,
        track_id: i64,
        now_secs: i64,
        utc_offset_min: i32,
    ) -> Result<TrackListeningStatsDto, StorageError> {
        let mut tx = self.pool.begin().await?;

        let (first, last, counted, listened, skipped, completed, stopped): (
            Option<i64>,
            Option<i64>,
            i64,
            i64,
            i64,
            i64,
            i64,
        ) = sqlx::query_as(
            r#"
            SELECT MIN(CASE WHEN counted = 1 THEN started_at END),
                   MAX(CASE WHEN counted = 1 THEN started_at END),
                   COALESCE(SUM(counted), 0),
                   COALESCE(SUM(listened_ms), 0),
                   COALESCE(SUM(end_reason = 'skipped'), 0),
                   COALESCE(SUM(end_reason = 'completed'), 0),
                   COALESCE(SUM(end_reason = 'stopped'), 0)
            FROM play_events WHERE track_id = ?1;
            "#,
        )
        .bind(track_id)
        .fetch_one(&mut *tx)
        .await?;
        let ended = (skipped + completed + stopped) as f64;

        let monthly: Vec<(String, i64)> = sqlx::query_as(
            r#"
            SELECT strftime('%Y-%m', started_at + utc_offset_min * 60, 'unixepoch') AS month,
                   COUNT(*)
            FROM play_events WHERE track_id = ?1 AND counted = 1
            GROUP BY month;
            "#,
        )
        .bind(track_id)
        .fetch_all(&mut *tx)
        .await?;
        let plays_per_month = last_months(now_secs, utc_offset_min)
            .into_iter()
            .map(|(year, month)| {
                let label = format!("{year:04}-{month:02}");
                let count = monthly
                    .iter()
                    .find(|(m, _)| *m == label)
                    .map_or(0, |(_, c)| *c);
                MonthCountDto {
                    month: label,
                    count,
                }
            })
            .collect();

        let best_sql = format!(
            r#"
            SELECT {LOCAL_DAY} AS day, SUM(e.listened_ms) AS ms
            FROM play_events e WHERE e.track_id = ?1
            GROUP BY day ORDER BY ms DESC, day DESC LIMIT 1;
            "#
        );
        let best: Option<(i64, i64)> = sqlx::query_as(sqlx::AssertSqlSafe(best_sql))
            .bind(track_id)
            .fetch_optional(&mut *tx)
            .await?;

        Ok(TrackListeningStatsDto {
            first_played_at: first,
            last_played_at: last,
            counted_plays: counted,
            skips: skipped,
            skip_rate: if ended > 0.0 {
                skipped as f64 / ended
            } else {
                0.0
            },
            completion_rate: if ended > 0.0 {
                completed as f64 / ended
            } else {
                0.0
            },
            listened_ms: listened,
            plays_per_month,
            best_day: best.map(|(day, ms)| DailyDto {
                date: day_label(day),
                ms,
            }),
        })
    }
}
