//! Migration v25: join the pieces of old plays and give them their local time.

use crate::{Database, StorageError};
use domain::listening::play_threshold_ms;

/// Two pieces of one track further apart than this are separate listens.
const MAX_GAP_SECS: i64 = 60;
/// The old logger wrote a piece about every 5 s, so a listen may overshoot the track by one piece.
const PIECE_MS: i64 = 5_000;

#[derive(sqlx::FromRow)]
struct LegacyRow {
    id: i64,
    track_id: i64,
    started_at: i64,
    ended_at: i64,
    listened_ms: i64,
    track_duration_ms: i64,
    counted: bool,
}

impl LegacyRow {
    /// True when `next` continues this listen instead of starting the track again.
    fn continues_with(&self, next: &Self) -> bool {
        let duration = self.track_duration_ms;
        let fits = duration <= 0
            || (self.listened_ms < duration
                && self.listened_ms + next.listened_ms <= duration + PIECE_MS);
        self.track_id == next.track_id && next.started_at - self.ended_at <= MAX_GAP_SECS && fits
    }

    fn absorb(&mut self, next: &Self) {
        self.listened_ms += next.listened_ms;
        self.ended_at = self.ended_at.max(next.ended_at);
        self.counted |= next.counted;
    }

    fn is_counted(&self) -> bool {
        let threshold = play_threshold_ms(self.track_duration_ms.max(0) as u64);
        self.counted || self.listened_ms.max(0) as u64 >= threshold
    }
}

impl Database {
    /// Migration v25: before v10 the app logged one row per ~5 s of playback, so one listen became
    /// dozens of `legacy` rows, none long enough to count as a play, all without a UTC offset.
    ///
    /// Joins them back into whole listens. The total listening time and the counters in `tracks`
    /// stay as they are.
    pub(crate) async fn migrate_v25(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        let rows: Vec<LegacyRow> = sqlx::query_as(
            "SELECT id, track_id, started_at,
                    COALESCE(ended_at, started_at + listened_ms / 1000) AS ended_at,
                    listened_ms, track_duration_ms, counted
             FROM play_events WHERE end_reason = 'legacy' ORDER BY started_at, id;",
        )
        .fetch_all(&mut *tx)
        .await?;

        let total_before: i64 = rows.iter().map(|row| row.listened_ms).sum();
        let mut listens: Vec<LegacyRow> = Vec::new();
        for row in rows {
            let Some(open) = listens.last_mut().filter(|open| open.continues_with(&row)) else {
                listens.push(row);
                continue;
            };
            open.absorb(&row);
            sqlx::query("DELETE FROM play_events WHERE id = ?1;")
                .bind(row.id)
                .execute(&mut *tx)
                .await?;
        }
        for listen in &listens {
            sqlx::query(
                "UPDATE play_events SET listened_ms = ?2, ended_at = ?3, counted = ?4 WHERE id = ?1;",
            )
            .bind(listen.id)
            .bind(listen.listened_ms)
            .bind(listen.ended_at)
            .bind(listen.is_counted())
            .execute(&mut *tx)
            .await?;
        }

        let total_after: i64 = sqlx::query_scalar(
            "SELECT COALESCE(SUM(listened_ms), 0) FROM play_events WHERE end_reason = 'legacy';",
        )
        .fetch_one(&mut *tx)
        .await?;
        if total_after != total_before {
            return Err(StorageError::Migration(format!(
                "v25 would change the listening time from {total_before} to {total_after} ms"
            )));
        }

        // `localtime` applies the time zone rules in force at each play, daylight saving included.
        sqlx::query(
            "UPDATE play_events
             SET utc_offset_min =
                 (unixepoch(started_at, 'unixepoch', 'localtime') - started_at) / 60
             WHERE end_reason = 'legacy' AND utc_offset_min = 0;",
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query("PRAGMA user_version = 25;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
