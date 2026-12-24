//! Lists whose order is worked out here and not by SQLite.

use super::builder::*;
use super::*;
use crate::sql_helpers::{SQLITE_IN_CHUNK, in_placeholders};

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
        .map(|ts| ((now_secs - ts).max(0) as f64) / 86_400.0)
        .unwrap_or(365.0);
    let weight = play_count as f64
        + if is_favorite { 5.0 } else { 0.0 }
        + if rating >= 4 { rating as f64 } else { 0.0 };
    weight * (1.0 + days_since).log2()
}

/// Whether the list is ranked here: the default order of a saved smart playlist or of the forgotten
/// gems. Sorting or grouping such a list is left to SQLite.
pub(super) fn has_own_ranking(q: &LibraryTrackQuery, scope: &QueryScope) -> bool {
    (q.sort_field.is_empty() || q.sort_field == "default")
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
            "SELECT t.id, t.play_count, t.last_played_at, t.is_favorite, t.rating, t.duration_ms, t.file_size \
             {} {filter_sql};",
            from_sql(&[&filter_sql])
        );
        let rows = sqlx::query_with(sqlx::AssertSqlSafe(sql), args)
            .fetch_all(&self.pool)
            .await?;

        let total_duration_ms = rows.iter().map(|r| r.get::<i64, _>("duration_ms")).sum();
        let total_size_bytes = rows.iter().map(|r| r.get::<i64, _>("file_size")).sum();
        let mut ids: Vec<i64> = if let Some(ids) = &scope.smart_ids {
            let rank: HashMap<i64, usize> =
                ids.iter().enumerate().map(|(i, id)| (*id, i)).collect();
            let mut matched: Vec<i64> = rows.into_iter().map(|r| r.get("id")).collect();
            matched.sort_by_key(|id| rank.get(id).copied().unwrap_or(usize::MAX));
            matched
        } else {
            let mut scored: Vec<(i64, f64)> = rows
                .into_iter()
                .map(|r| {
                    let id: i64 = r.get("id");
                    let plays: i64 = r.get::<Option<i64>, _>("play_count").unwrap_or(0);
                    let last: Option<i64> = r.get("last_played_at");
                    let fav: bool = r.get::<Option<bool>, _>("is_favorite").unwrap_or(false);
                    let rating: i64 = r.get::<Option<i64>, _>("rating").unwrap_or(0);
                    (id, forgotten_gem_score(plays, last, fav, rating, now_secs))
                })
                .collect();
            scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
            scored.into_iter().map(|(id, _)| id).collect()
        };

        if q.sort_order.eq_ignore_ascii_case("desc") {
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
        summary: LibrarySummary,
        page_size: u32,
        now_secs: i64,
    ) -> Result<LibraryTrackPage, StorageError> {
        let RankedTracks {
            ids: ranked_ids,
            total_duration_ms,
            total_size_bytes,
        } = self.ranked_tracks(q, scope, now_secs).await?;
        let total_u64 = ranked_ids.len() as u64;
        let max_page = total_u64.div_ceil(u64::from(page_size)).max(1) as u32;
        let page = q.page.max(1).min(max_page);
        let start = ((page - 1) as usize) * (page_size as usize);
        let end = (start + page_size as usize).min(ranked_ids.len());
        let slice = &ranked_ids[start..end];

        let mut tracks = Vec::with_capacity(slice.len());
        if !slice.is_empty() {
            let mut by_id: HashMap<i64, TrackRecord> = HashMap::with_capacity(slice.len());
            for chunk in slice.chunks(SQLITE_IN_CHUNK) {
                let placeholders = in_placeholders(chunk.len());
                let fetch_sql = format!("SELECT * FROM tracks WHERE id IN ({placeholders});");
                let mut fq = sqlx::query_as::<_, TrackRecord>(sqlx::AssertSqlSafe(fetch_sql));
                for id in chunk {
                    fq = fq.bind(*id);
                }
                for tr in fq.fetch_all(&self.pool).await? {
                    by_id.insert(tr.id, tr);
                }
            }
            for id in slice {
                if let Some(tr) = by_id.remove(id) {
                    tracks.push(tr);
                }
            }
        }

        Ok(LibraryTrackPage {
            tracks,
            total: total_u64,
            total_duration_ms,
            total_size_bytes,
            page,
            page_size,
            library_total: summary.total_tracks,
            library_duration_ms: summary.total_duration_ms,
            letter_offsets: Vec::new(),
            groups: Vec::new(),
        })
    }
}
