//! SQLite-backed library queries: summary, paginated tracks, search, sorting, letter offsets,
//! album stats, and track ID sampling for shuffle-all without sending 50k rows over IPC.

mod album_stats;
mod artists;
mod builder;
mod facets;
mod groups;
mod page_sql;
mod ranking;
mod track_ids;

use crate::sql_helpers::unix_now_secs;
use crate::{Database, StorageError, TrackRecord};
pub use album_stats::AlbumWithStatsRecord;
pub use artists::{ArtistSummary, ArtistTracks};
pub(crate) use builder::Filters;
use builder::*;
use domain::CamelotKey;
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

/// Which rows of a list a page holds. A page past the end is the last one.
struct PageWindow {
    page: u32,
    page_size: u32,
    offset: u64,
}

impl PageWindow {
    fn of(q: &LibraryTrackQuery, total: u64) -> Self {
        let page_size = q.page_size.clamp(1, MAX_PAGE_SIZE);
        let last = total.div_ceil(u64::from(page_size)).max(1) as u32;
        let page = q.page.clamp(1, last);
        Self {
            page,
            page_size,
            offset: u64::from(page - 1) * u64::from(page_size),
        }
    }
}

/// Parts of a query that need the database (or the domain rules) before the SQL can be built.
#[derive(Debug, Default)]
struct QueryScope {
    /// Tracks of the saved smart playlist, in its order.
    smart_ids: Option<Vec<i64>>,
    /// Spellings of the wanted key that occur in the library.
    key_spellings: Option<Vec<String>>,
    /// Distinct key tags mapped to their Camelot sort value (`1A = 2 … 12B = 25`), when sorting by
    /// key. Matches `camelotSortValue` in the UI.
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
            total_tracks: total_tracks as u64,
            total_albums: total_albums as u64,
            total_duration_ms,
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
        match path.map(str::trim) {
            None | Some("") => Ok(None),
            Some(path) => self.find_track_by_path_or_uri(path).await,
        }
    }

    /// Lists all tracks belonging to one album, ordered by disc, track number, and title.
    pub async fn list_tracks_by_album(
        &self,
        album_id: i64,
    ) -> Result<Vec<TrackRecord>, StorageError> {
        Ok(sqlx::query_as(
            "SELECT * FROM tracks WHERE album_id = ?1
             ORDER BY COALESCE(disc_no, 1), COALESCE(track_no, 0), title COLLATE NOCASE, id;",
        )
        .bind(album_id)
        .fetch_all(&self.pool)
        .await?)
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
        let scope = self.resolve_scope(q, now_secs).await?;
        if has_own_ranking(q, &scope) {
            return self.query_custom_ranked_page(q, &scope, now_secs).await;
        }

        let (filter_sql, args) = where_sql(q, &scope, now_secs);
        let from = from_sql(&[&filter_sql]);
        let count_sql = format!(
            "SELECT COUNT(*), COALESCE(SUM(t.duration_ms), 0), COALESCE(SUM(t.file_size), 0) \
             {from} {filter_sql};"
        );
        let (total, total_duration_ms, total_size_bytes): (i64, i64, i64) =
            sqlx::query_as_with(sqlx::AssertSqlSafe(count_sql), args.clone())
                .fetch_one(&self.pool)
                .await?;
        let total = total as u64;
        // Without a filter the list is the library.
        let summary = if filter_sql.is_empty() {
            LibrarySummary {
                total_tracks: total,
                total_duration_ms,
                ..LibrarySummary::default()
            }
        } else {
            self.page_summary(q).await?
        };
        let window = PageWindow::of(q, total);
        let offset = window.offset as i64;

        let (order_sql, letter_col) = order_by_sql(q, &scope);
        let mut page_args = args;
        let _ = page_args.add(window.page_size);
        let _ = page_args.add(offset);

        let group_key = group_key_sql(q.group_by.as_deref());
        let key_column = group_key
            .as_deref()
            .map_or_default(|sql| format!(", {sql} AS group_key"));
        let page_sql = page_sql(q, &filter_sql, &order_sql, &key_column, offset);
        let rows = sqlx::query_with(sqlx::AssertSqlSafe(page_sql), page_args)
            .fetch_all(&self.pool)
            .await?;
        let tracks = rows
            .iter()
            .map(TrackRecord::from_row)
            .collect::<Result<_, _>>()?;
        let groups = match &group_key {
            Some(key_sql) if !q.skip_groups => {
                let row_keys: Vec<String> = rows.iter().map(|row| row.get("group_key")).collect();
                self.page_groups(q, &scope, key_sql, now_secs, &row_keys)
                    .await?
            }
            _ => Vec::new(),
        };
        let letter_offsets = match letter_col.filter(|_| q.include_letter_offsets) {
            Some(col) => {
                self.compute_letter_offsets(q, &scope, col, now_secs)
                    .await?
            }
            None => Vec::new(),
        };

        Ok(LibraryTrackPage {
            tracks,
            total,
            total_duration_ms,
            total_size_bytes,
            page: window.page,
            page_size: window.page_size,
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
        let sorts_by_key = q.sort_field.trim() == "key";
        let stored_keys = if wanted_key.is_some() || sorts_by_key {
            self.stored_keys().await?
        } else {
            Vec::new()
        };
        Ok(QueryScope {
            smart_ids,
            key_spellings: wanted_key.map(|wanted| {
                let wanted = CamelotKey::parse(wanted);
                stored_keys
                    .iter()
                    .filter(|(_, key)| Some(*key) == wanted)
                    .map(|(spelling, _)| spelling.clone())
                    .collect()
            }),
            key_ranks: stored_keys
                .into_iter()
                .filter(|_| sorts_by_key)
                .map(|(spelling, key)| {
                    (spelling, i64::from(key.number) * 2 + i64::from(!key.minor))
                })
                .collect(),
        })
    }

    /// Every key tag in the library that names a key. Files say `8A`, `Am`, `A minor`…
    async fn stored_keys(&self) -> Result<Vec<(String, CamelotKey)>, StorageError> {
        let spellings: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT initial_key FROM tracks WHERE initial_key IS NOT NULL;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(spellings
            .into_iter()
            .filter_map(|spelling| CamelotKey::parse(&spelling).map(|key| (spelling, key)))
            .collect())
    }
}

#[cfg(test)]
#[path = "library_query_test.rs"]
mod tests;
