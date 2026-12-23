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
use domain::recap_range::ResolvedRange;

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
