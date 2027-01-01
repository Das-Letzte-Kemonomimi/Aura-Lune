//! Per-track listening statistics for the track statistics dialog.

use super::dto::{MonthCountDto, TrackListeningStatsDto};
use super::totals::LOCAL_DAY;
use super::{month_label, month_number, share};
use crate::{Database, StorageError};
use std::collections::HashMap;

const MONTHS_SHOWN: i64 = 12;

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
        let ended = skipped + completed + stopped;

        let monthly: HashMap<String, i64> = sqlx::query_as::<_, (String, i64)>(
            r#"
            SELECT strftime('%Y-%m', started_at + utc_offset_min * 60, 'unixepoch') AS month,
                   COUNT(*)
            FROM play_events WHERE track_id = ?1 AND counted = 1
            GROUP BY month;
            "#,
        )
        .bind(track_id)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .collect();
        let this_month = month_number(now_secs, utc_offset_min);
        let plays_per_month = (this_month - MONTHS_SHOWN + 1..=this_month)
            .map(month_label)
            .map(|month| MonthCountDto {
                count: monthly.get(&month).copied().unwrap_or(0),
                month,
            })
            .collect();

        let best_sql = format!(
            r#"
            SELECT date({LOCAL_DAY} * 86400, 'unixepoch') AS date, SUM(e.listened_ms) AS ms
            FROM play_events e WHERE e.track_id = ?1
            GROUP BY date ORDER BY ms DESC, date DESC LIMIT 1;
            "#
        );
        let best_day = sqlx::query_as(sqlx::AssertSqlSafe(best_sql))
            .bind(track_id)
            .fetch_optional(&mut *tx)
            .await?;

        Ok(TrackListeningStatsDto {
            first_played_at: first,
            last_played_at: last,
            counted_plays: counted,
            skips: skipped,
            skip_rate: share(skipped, ended),
            completion_rate: share(completed, ended),
            listened_ms: listened,
            plays_per_month,
            best_day,
        })
    }
}
