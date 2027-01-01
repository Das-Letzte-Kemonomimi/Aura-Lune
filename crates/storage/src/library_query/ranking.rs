//! Lists whose order is worked out here and not by SQLite.

use super::builder::*;
use super::*;
use std::collections::HashSet;

pub(super) const FORGOTTEN_MIN_PLAYS: i64 = 3;

pub(super) const FORGOTTEN_MIN_AGE_SECS: i64 = 30 * 24 * 60 * 60;

pub(super) fn forgotten_gem_score(
    play_count: i64,
    last_played_at: Option<i64>,
    is_favorite: bool,
    rating: i64,
    now_secs: i64,
) -> f64 {
    let days_since = last_played_at
        .filter(|&ts| ts > 0)
        .map_or(365.0, |ts| ((now_secs - ts).max(0) as f64) / 86_400.0);
    let weight = play_count as f64
        + if is_favorite { 5.0 } else { 0.0 }
        + if rating >= 4 { rating as f64 } else { 0.0 };
    weight * (1.0 + days_since).log2()
}

/// Whether the list is ranked here: the default order of a saved smart playlist or of the forgotten
/// gems. Sorting or grouping such a list is left to SQLite.
pub(super) fn has_own_ranking(q: &LibraryTrackQuery, scope: &QueryScope) -> bool {
    matches!(q.sort_field.trim(), "" | "default")
        && group_key_sql(q.group_by.as_deref()).is_none()
        && (scope.smart_ids.is_some() || q.smart_filter.as_deref() == Some("forgotten"))
}

/// Every match in its ranked order.
pub(super) struct RankedTracks {
    pub(super) ids: Vec<i64>,
    total_duration_ms: i64,
    total_size_bytes: i64,
}

impl Database {
    /// Ranks a list for which [`has_own_ranking`] holds.
    pub(super) async fn ranked_tracks(
        &self,
        q: &LibraryTrackQuery,
        scope: &QueryScope,
        now_secs: i64,
    ) -> Result<RankedTracks, StorageError> {
        let (filter_sql, args) = where_sql(q, scope, now_secs);
        let sql = format!(
            "SELECT t.id, COALESCE(t.play_count, 0), t.last_played_at, COALESCE(t.is_favorite, 0), \
                    COALESCE(t.rating, 0), t.duration_ms, t.file_size {} {filter_sql};",
            from_sql(&[&filter_sql])
        );
        type Row = (i64, i64, Option<i64>, bool, i64, i64, i64);
        let rows: Vec<Row> = sqlx::query_as_with(sqlx::AssertSqlSafe(sql), args)
            .fetch_all(&self.pool)
            .await?;

        let total_duration_ms = rows.iter().map(|row| row.5).sum();
        let total_size_bytes = rows.iter().map(|row| row.6).sum();
        let mut ids: Vec<i64> = if let Some(smart_ids) = &scope.smart_ids {
            let matches: HashSet<i64> = rows.iter().map(|row| row.0).collect();
            smart_ids
                .iter()
                .copied()
                .filter(|id| matches.contains(id))
                .collect()
        } else {
            let mut scored: Vec<(i64, f64)> = rows
                .into_iter()
                .map(|(id, plays, last, favorite, rating, ..)| {
                    let score = forgotten_gem_score(plays, last, favorite, rating, now_secs);
                    (id, score)
                })
                .collect();
            scored.sort_by(|a, b| b.1.total_cmp(&a.1));
            scored.into_iter().map(|(id, _)| id).collect()
        };

        if sort_dir(q) == "DESC" {
            ids.reverse();
        }
        Ok(RankedTracks {
            ids,
            total_duration_ms,
            total_size_bytes,
        })
    }

    pub(super) async fn query_custom_ranked_page(
        &self,
        q: &LibraryTrackQuery,
        scope: &QueryScope,
        now_secs: i64,
    ) -> Result<LibraryTrackPage, StorageError> {
        let ranked = self.ranked_tracks(q, scope, now_secs).await?;
        let total = ranked.ids.len() as u64;
        let window = PageWindow::of(q, total);
        let ids: Vec<i64> = ranked
            .ids
            .into_iter()
            .skip(window.offset as usize)
            .take(window.page_size as usize)
            .collect();
        let tracks = sqlx::query_as(
            "SELECT t.* FROM json_each(?1) picked JOIN tracks t ON t.id = picked.value
             ORDER BY picked.key;",
        )
        .bind(json_array(&ids))
        .fetch_all(&self.pool)
        .await?;
        let summary = self.page_summary(q).await?;
        Ok(LibraryTrackPage {
            tracks,
            total,
            total_duration_ms: ranked.total_duration_ms,
            total_size_bytes: ranked.total_size_bytes,
            page: window.page,
            page_size: window.page_size,
            library_total: summary.total_tracks,
            library_duration_ms: summary.total_duration_ms,
            letter_offsets: Vec::new(),
            groups: Vec::new(),
        })
    }
}
