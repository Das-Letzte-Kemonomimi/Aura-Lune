//! Recap and Stats queries over `play_events`, split by theme.
//!
//! [`Database::get_recap`] runs every section inside one read transaction, so the numbers of a
//! single response always describe the same snapshot of the history. Only counted plays
//! (`counted = 1`) are plays; every event counts toward listening time.

mod dto;
mod genres;
mod habits;
mod library_mix;
mod rhythm;
mod sound;
mod tops;
mod totals;
mod track_stats;

pub use dto::*;

use crate::{Database, StorageError};
use domain::recap_range::{ResolvedRange, local_date};

/// `part` of `whole` as `0.0..=1.0`; 0 of nothing.
fn share(part: i64, whole: i64) -> f64 {
    if whole == 0 {
        return 0.0;
    }
    part as f64 / whole as f64
}

/// `YYYY-MM` for a month numbered `year * 12 + month - 1`.
fn month_label(index: i64) -> String {
    format!(
        "{:04}-{:02}",
        index.div_euclid(12),
        index.rem_euclid(12) + 1
    )
}

/// The number of the month that `now_secs` falls in.
fn month_number(now_secs: i64, utc_offset_min: i32) -> i64 {
    let (year, month, _) = local_date(now_secs, utc_offset_min);
    i64::from(year) * 12 + i64::from(month) - 1
}

impl Database {
    /// Builds the whole recap for a resolved range.
    ///
    /// `utc_offset_min` is the user's current offset; it decides which local days the range and
    /// "now" fall on. Hour and day buckets use the offset stored on each event.
    pub async fn get_recap(
        &self,
        range: &ResolvedRange,
        utc_offset_min: i32,
        now_secs: i64,
    ) -> Result<RecapDto, StorageError> {
        let mut tx = self.pool.begin().await?;
        let conn = &mut *tx;

        let totals = totals::recap_totals(conn, range).await?;
        let total_ms = totals.current.listened_ms;
        Ok(RecapDto {
            from: range.from,
            to: range.to,
            prev_from: range.prev_from,
            prev_to: range.prev_to,
            tops: tops::recap_tops(conn, range, total_ms).await?,
            rhythm: rhythm::recap_rhythm(conn, range, utc_offset_min, totals.listening_since)
                .await?,
            habits: habits::recap_habits(conn, range, utc_offset_min, now_secs).await?,
            sound: sound::recap_sound(conn, range).await?,
            audiophile: sound::recap_audiophile(conn, range).await?,
            library: library_mix::recap_library(conn, now_secs, utc_offset_min).await?,
            milestones: library_mix::recap_milestones(conn, range).await?,
            available_years: library_mix::available_years(conn).await?,
            totals,
        })
    }
}
