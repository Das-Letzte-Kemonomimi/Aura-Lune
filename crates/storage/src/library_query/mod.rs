//! SQLite-backed library queries: summary, paginated tracks, search, sorting, letter offsets,
//! album stats, and track ID sampling for shuffle-all without sending 50k rows over IPC.

mod album_stats;
mod builder;
mod ranking;

use crate::sql_helpers::unix_now_secs;
use crate::{Database, StorageError, TrackRecord};
pub use album_stats::AlbumWithStatsRecord;
use builder::*;
use serde::{Deserialize, Serialize};
use sqlx::{Arguments, FromRow, Row};
use std::collections::HashMap;

/// Large enough to collect a whole filtered list for the queue in a few calls.
const MAX_PAGE_SIZE: u32 = 5000;

/// Aggregate library totals shown in the Library header without loading all tracks into JS.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibrarySummary {
    pub total_tracks: u64,
    pub total_albums: u64,
    pub total_duration_ms: i64,
}

/// Filter, sort, and pagination parameters for [`Database::query_library_tracks`].
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LibraryTrackQuery {
    pub search: Option<String>,
    /// `"all" | "flac" | "mp3" | "opus" | "wav" | "lossless"`
    pub format_filter: Option<String>,
    /// `"all" | "favorites" | "history" | "top_played" | "hires" | "forgotten" | "high_bpm" | "top_rated" | "downloaded"`
    pub smart_filter: Option<String>,
    /// When set, constrains results to tracks matching the saved smart playlist.
    pub smart_playlist_id: Option<i64>,
    pub facet_format: Option<String>,
    pub facet_artist: Option<String>,
    pub facet_composer: Option<String>,
    pub facet_album_id: Option<i64>,
    /// One genre of the tag, which may hold several joined with `; `.
    pub facet_genre: Option<String>,
    /// First year of a decade (`1990` matches 1990 to 1999).
    pub decade: Option<i64>,
    pub min_rating: Option<i64>,
    pub min_bpm: Option<f64>,
    /// Exclusive, so neighbouring tempo ranges never share a track.
    pub max_bpm: Option<f64>,
    /// Musical key in any notation (`8A`, `Am`); matches every spelling of the same key.
    pub key: Option<String>,
    /// `"album" | "artist" | "year"`: lists the tracks group by group and fills `groups`.
    pub group_by: Option<String>,
    /// With `group_by`: only the tracks of this group.
    pub group_key: Option<String>,
    pub hide_duplicates: bool,
    pub sort_field: String,
    pub sort_order: String,
    /// 1-based page index.
    pub page: u32,
    /// Number of rows per page (clamped to `1..=5000`).
    pub page_size: u32,
    pub include_letter_offsets: bool,
    /// Skips computing `groups` (used by bulk fetches like Shuffle All that only need rows).
    pub skip_groups: bool,
    /// Skips the full-library summary scan when the caller does not need `library_total`.
    pub skip_summary: bool,
}

/// One group of a grouped page, in list order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryTrackGroup {
    /// Album id, artist name or year; empty for tracks without one.
    pub key: String,
    /// Matching tracks of the whole group, on every page.
    pub track_count: u64,
    pub duration_ms: i64,
    /// How many consecutive rows of this page belong to the group.
    pub page_rows: u64,
}

/// A single SQLite page of tracks plus counts and optional A–Z jump-rail offsets.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryTrackPage {
    pub tracks: Vec<TrackRecord>,
    pub total: u64,
    /// Length and size of every matching track, not just this page.
    pub total_duration_ms: i64,
    pub total_size_bytes: i64,
    pub page: u32,
    pub page_size: u32,
    pub library_total: u64,
    pub library_duration_ms: i64,
    pub letter_offsets: Vec<(String, u64)>,
    pub groups: Vec<LibraryTrackGroup>,
}

/// Parts of a query that need the database (or the domain rules) before the SQL can be built.
#[derive(Debug, Default)]
struct QueryScope {
    /// Tracks of the saved smart playlist, in its order.
    smart_ids: Option<Vec<i64>>,
    /// Spellings of the wanted key that occur in the library.
    key_spellings: Option<Vec<String>>,
    /// Distinct key tags mapped to their Camelot sort value (`1A = 2 … 12B = 25`), when sorting by key.
    key_ranks: Vec<(String, i64)>,
}

impl Database {
    /// Returns aggregate track count, album count, and total duration in milliseconds.
    pub async fn library_summary(&self) -> Result<LibrarySummary, StorageError> {
        let (total_tracks, total_duration_ms, total_albums): (i64, i64, i64) = sqlx::query_as(
            "SELECT COUNT(*), COALESCE(SUM(duration_ms), 0), (SELECT COUNT(*) FROM albums) FROM tracks;",
        )
        .fetch_one(&self.pool)
        .await?;
        Ok(LibrarySummary {
            total_tracks: total_tracks.max(0) as u64,
            total_albums: total_albums.max(0) as u64,
            total_duration_ms: total_duration_ms.max(0),
        })
    }

    /// Loads one track by `id` or `path` without transferring the whole library.
    pub async fn get_library_track(
        &self,
        track_id: Option<i64>,
        path: Option<&str>,
    ) -> Result<Option<TrackRecord>, StorageError> {
        if let Some(id) = track_id {
            if let Some(track) = self.get_track_by_id(id).await? {
                return Ok(Some(track));
            }
        }
        if let Some(p) = path.map(str::trim).filter(|s| !s.is_empty()) {
            return self.find_track_by_path_or_uri(p).await;
        }
        Ok(None)
    }

    /// Lists all tracks belonging to one album, ordered by disc, track number, and title.
    pub async fn list_tracks_by_album(
        &self,
        album_id: i64,
    ) -> Result<Vec<TrackRecord>, StorageError> {
        let rows = sqlx::query_as::<_, TrackRecord>(
            "SELECT * FROM tracks WHERE album_id = ?1 ORDER BY COALESCE(disc_no, 1), COALESCE(track_no, 0), title COLLATE NOCASE, id;",
        )
        .bind(album_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows)
    }

    async fn resolve_saved_smart_ids(
        &self,
        smart_playlist_id: Option<i64>,
        now_secs: i64,
    ) -> Result<Option<Vec<i64>>, StorageError> {
        let Some(id) = smart_playlist_id else {
            return Ok(None);
        };
        let raw: Option<String> =
            sqlx::query_scalar("SELECT rules_json FROM smart_playlists WHERE id = ?1 LIMIT 1;")
                .bind(id)
                .fetch_optional(&self.pool)
                .await?;
        let Some(raw) = raw else {
            return Ok(Some(Vec::new()));
        };
        let rules: domain::smart_playlist::SmartRules = serde_json::from_str(&raw)?;
        let ids = self.smart_playlist_track_ids(&rules, now_secs).await?;
        Ok(Some(ids))
    }

    /// Queries a single page of tracks from SQLite with filtering, sorting, counts, and optional
    /// A–Z letter bucket offsets.
    pub async fn query_library_tracks(
        &self,
        q: &LibraryTrackQuery,
    ) -> Result<LibraryTrackPage, StorageError> {
        let now_secs = unix_now_secs();
        let page_size = q.page_size.clamp(1, MAX_PAGE_SIZE);
        let summary = if q.skip_summary {
            LibrarySummary::default()
        } else {
            self.library_summary().await?
        };
        let scope = self.resolve_scope(q, now_secs).await?;
        let group_key = group_key_sql(q.group_by.as_deref());

        // Special rankings that preserve non-SQL ordering (saved smart playlist rank or forgotten gem score).
        if (q.sort_field.is_empty() || q.sort_field == "default")
            && group_key.is_none()
            && (scope.smart_ids.is_some() || q.smart_filter.as_deref() == Some("forgotten"))
        {
            return self
                .query_custom_ranked_page(q, &scope, summary, page_size, now_secs)
                .await;
        }

        let (filter_sql, count_args) = where_sql(q, &scope, now_secs);
        let from = from_sql(&[&filter_sql]);
        let count_sql = format!(
            "SELECT COUNT(*), COALESCE(SUM(t.duration_ms), 0), COALESCE(SUM(t.file_size), 0) \
             {from} {filter_sql};"
        );
        let (total, total_duration_ms, total_size_bytes): (i64, i64, i64) =
            sqlx::query_as_with(sqlx::AssertSqlSafe(count_sql), count_args)
                .fetch_one(&self.pool)
                .await?;
        let total_u64 = total.max(0) as u64;
        let max_page = total_u64.div_ceil(u64::from(page_size)).max(1) as u32;
        let page = q.page.max(1).min(max_page);
        let offset = i64::from(page - 1) * i64::from(page_size);

        let (order_sql, letter_col) = order_by_sql(q, &scope);
        let (_, mut page_args) = where_sql(q, &scope, now_secs);
        let _ = page_args.add(i64::from(page_size));
        let _ = page_args.add(offset);

        let key_column = group_key
            .as_deref()
            .map(|sql| format!(", {sql} AS group_key"))
            .unwrap_or_default();
        let page_sql = format!(
            "SELECT t.*{key_column} {} {filter_sql} ORDER BY {order_sql} LIMIT ? OFFSET ?;",
            page_from_sql(q, &filter_sql, &[&key_column, &filter_sql, &order_sql])
        );
        let rows = sqlx::query_with(sqlx::AssertSqlSafe(page_sql), page_args)
            .fetch_all(&self.pool)
            .await?;
        let mut tracks = Vec::with_capacity(rows.len());
        let mut row_keys: Vec<String> = Vec::new();
        for row in rows {
            tracks.push(TrackRecord::from_row(&row)?);
            if group_key.is_some() {
                row_keys.push(row.try_get("group_key")?);
            }
        }
        let groups = match &group_key {
            Some(key_sql) if !q.skip_groups => {
                self.page_groups(q, &scope, key_sql, now_secs, &row_keys)
                    .await?
            }
            _ => Vec::new(),
        };

        let letter_offsets = if q.include_letter_offsets {
            if let Some(col) = letter_col {
                self.compute_letter_offsets(q, &scope, col, now_secs)
                    .await?
            } else {
                Vec::new()
            }
        } else {
            Vec::new()
        };

        Ok(LibraryTrackPage {
            tracks,
            total: total_u64,
            total_duration_ms,
            total_size_bytes,
            page,
            page_size,
            library_total: summary.total_tracks,
            library_duration_ms: summary.total_duration_ms,
            letter_offsets,
            groups,
        })
    }

    async fn resolve_scope(
        &self,
        q: &LibraryTrackQuery,
        now_secs: i64,
    ) -> Result<QueryScope, StorageError> {
        let smart_ids = self
            .resolve_saved_smart_ids(q.smart_playlist_id, now_secs)
            .await?;
        let wanted_key = q.key.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let key_spellings = match wanted_key {
            Some(key) => Some(self.key_spellings(key).await?),
            None => None,
        };
        let key_ranks = if q.sort_field.trim() == "key" {
            self.camelot_key_ranks().await?
        } else {
            Vec::new()
        };
        Ok(QueryScope {
            smart_ids,
            key_spellings,
            key_ranks,
        })
    }

    /// Maps every distinct `initial_key` string in the library that parses as a Camelot key to its
    /// sortable Camelot position (`1A = 2, 1B = 3 … 12B = 25`), matching frontend `camelotSortValue`.
    async fn camelot_key_ranks(&self) -> Result<Vec<(String, i64)>, StorageError> {
        let spellings: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT initial_key FROM tracks WHERE initial_key IS NOT NULL;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(spellings
            .into_iter()
            .filter_map(|spelling| {
                let parsed = domain::CamelotKey::parse(&spelling)?;
                let rank = i64::from(parsed.number) * 2 + if parsed.minor { 0 } else { 1 };
                Some((spelling, rank))
            })
            .collect())
    }

    /// Every value of the key tag that names the same key as `wanted` (files say `8A`, `Am`, `A minor`…).
    async fn key_spellings(&self, wanted: &str) -> Result<Vec<String>, StorageError> {
        let Some(wanted) = domain::CamelotKey::parse(wanted) else {
            return Ok(Vec::new());
        };
        let spellings: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT initial_key FROM tracks WHERE initial_key IS NOT NULL;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(spellings
            .into_iter()
            .filter(|spelling| domain::CamelotKey::parse(spelling) == Some(wanted))
            .collect())
    }

    /// The groups on a page (`row_keys`: the group of each row), with totals over all their matches.
    async fn page_groups(
        &self,
        q: &LibraryTrackQuery,
        scope: &QueryScope,
        key_sql: &str,
        now_secs: i64,
        row_keys: &[String],
    ) -> Result<Vec<LibraryTrackGroup>, StorageError> {
        // Only the groups on this page. Both halves can use the album index.
        let mut distinct: Vec<&String> = row_keys.iter().collect();
        distinct.dedup();
        let (filter_sql, mut args) = where_sql(q, scope, now_secs);
        let joiner = if filter_sql.is_empty() {
            "WHERE"
        } else {
            "AND"
        };
        let on_page = if q.group_by.as_deref() == Some("album") {
            let ids: Vec<i64> = distinct.iter().filter_map(|key| key.parse().ok()).collect();
            let _ = args.add(json_array(&ids));
            let known = "t.album_id IN (SELECT value FROM json_each(?))";
            if ids.len() == distinct.len() {
                known.to_string()
            } else {
                format!("({known} OR t.album_id IS NULL)")
            }
        } else {
            let _ = args.add(json_array(&distinct));
            format!("{key_sql} IN (SELECT value FROM json_each(?))")
        };
        let sql = format!(
            "SELECT {key_sql} AS group_key, COUNT(*), COALESCE(SUM(t.duration_ms), 0) \
             {} {filter_sql} {joiner} {on_page} GROUP BY group_key;",
            from_sql(&[key_sql, &filter_sql])
        );
        let totals: HashMap<String, (i64, i64)> =
            sqlx::query_as_with::<_, (String, i64, i64), _>(sqlx::AssertSqlSafe(sql), args)
                .fetch_all(&self.pool)
                .await?
                .into_iter()
                .map(|(key, count, duration_ms)| (key, (count, duration_ms)))
                .collect();

        let mut groups: Vec<LibraryTrackGroup> = Vec::new();
        for key in row_keys {
            if let Some(last) = groups.last_mut().filter(|group| group.key == *key) {
                last.page_rows += 1;
                continue;
            }
            let (count, duration_ms) = totals.get(key).copied().unwrap_or_default();
            groups.push(LibraryTrackGroup {
                key: key.clone(),
                track_count: count.max(0) as u64,
                duration_ms,
                page_rows: 1,
            });
        }
        Ok(groups)
    }

    async fn compute_letter_offsets(
        &self,
        q: &LibraryTrackQuery,
        scope: &QueryScope,
        col: &str,
        now_secs: i64,
    ) -> Result<Vec<(String, u64)>, StorageError> {
        let (filter_sql, args) = where_sql(q, scope, now_secs);
        let dir_desc = q.sort_order.eq_ignore_ascii_case("desc");
        let sql = format!(
            "SELECT CASE WHEN UPPER(SUBSTR(TRIM(COALESCE({col}, '')), 1, 1)) BETWEEN 'A' AND 'Z' \
             THEN UPPER(SUBSTR(TRIM(COALESCE({col}, '')), 1, 1)) ELSE '#' END AS bucket, \
             COUNT(*) AS cnt \
             {} {filter_sql} \
             GROUP BY bucket;",
            from_sql(&[&filter_sql])
        );
        let rows = sqlx::query_with(sqlx::AssertSqlSafe(sql), args)
            .fetch_all(&self.pool)
            .await?;
        let mut buckets: Vec<(String, u64)> = rows
            .into_iter()
            .map(|r| {
                let bucket: String = r.get("bucket");
                let cnt: i64 = r.get("cnt");
                (bucket, cnt.max(0) as u64)
            })
            .collect();
        buckets.sort_by(|a, b| {
            let ord = u8::from(a.0 == "#")
                .cmp(&u8::from(b.0 == "#"))
                .then_with(|| a.0.cmp(&b.0));
            if dir_desc {
                ord.reverse()
            } else {
                ord
            }
        });
        let mut offset = 0u64;
        let mut out = Vec::with_capacity(buckets.len());
        for (bucket, cnt) in buckets {
            if cnt > 0 {
                out.push((bucket, offset));
                offset += cnt;
            }
        }
        Ok(out)
    }

    /// Returns matching track IDs (optionally shuffled in SQLite) for bulk queue actions without
    /// pulling 50k JSON track records across IPC.
    pub async fn query_library_track_ids(
        &self,
        q: &LibraryTrackQuery,
        limit: Option<u32>,
        shuffle: bool,
    ) -> Result<Vec<i64>, StorageError> {
        let now_secs = unix_now_secs();
        let scope = self.resolve_scope(q, now_secs).await?;
        let (filter_sql, mut args) = where_sql(q, &scope, now_secs);
        let order_sql = if shuffle {
            "RANDOM()".to_string()
        } else {
            order_by_sql(q, &scope).0
        };
        let limit_sql = match limit {
            Some(lim) => {
                let _ = args.add(i64::from(lim));
                " LIMIT ?"
            }
            None => "",
        };
        let sql = format!(
            "SELECT t.id {} {filter_sql} ORDER BY {order_sql}{limit_sql};",
            from_sql(&[&filter_sql, &order_sql])
        );
        let ids: Vec<i64> = sqlx::query_scalar_with(sqlx::AssertSqlSafe(sql), args)
            .fetch_all(&self.pool)
            .await?;
        Ok(ids)
    }
}

#[cfg(test)]
#[path = "library_query_test.rs"]
mod tests;
