//! SQLite-backed library queries: summary, paginated tracks, search, sorting, letter offsets,
//! album stats, and track ID sampling for shuffle-all without sending 50k rows over IPC.

mod album_stats;
mod artists;
mod builder;
mod facets;
mod groups;
mod keys;
mod page_sql;
mod ranking;
mod track_ids;

use crate::sql_helpers::unix_now_secs;
use crate::{Database, StorageError, TrackRecord};
pub use album_stats::AlbumWithStatsRecord;
pub use artists::{ArtistSummary, ArtistTracks};
use builder::*;
pub use facets::{FacetColumn, FacetSelection, LibraryFacets};
use page_sql::page_sql;
use ranking::has_own_ranking;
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
    /// See [`Database::youtube_songs_without_album`].
    pub youtube_songs_without_album: u64,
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
        let youtube_songs_without_album = self.youtube_songs_without_album().await?.len() as u64;
        Ok(LibrarySummary {
            youtube_songs_without_album,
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
        if let Some(id) = track_id
            && let Some(track) = self.get_track_by_id(id).await?
        {
            return Ok(Some(track));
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
        let scope = self.resolve_scope(q, now_secs).await?;
        let group_key = group_key_sql(q.group_by.as_deref());

        if has_own_ranking(q, &scope) {
            let summary = self.page_summary(q).await?;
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
        // Without a filter the list is the library.
        let summary = if filter_sql.is_empty() {
            LibrarySummary {
                total_tracks: total_u64,
                total_duration_ms: total_duration_ms.max(0),
                ..LibrarySummary::default()
            }
        } else {
            self.page_summary(q).await?
        };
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
        let page_sql = page_sql(q, &filter_sql, &order_sql, &key_column, offset);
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

    /// The library totals a page carries, unless its caller does not need them.
    async fn page_summary(&self, q: &LibraryTrackQuery) -> Result<LibrarySummary, StorageError> {
        if q.skip_summary {
            return Ok(LibrarySummary::default());
        }
        self.library_summary().await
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
}

#[cfg(test)]
#[path = "library_query_test.rs"]
mod tests;
