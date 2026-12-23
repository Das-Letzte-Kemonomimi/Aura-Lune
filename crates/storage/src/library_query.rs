//! SQLite-backed library queries: summary, paginated tracks, search, sorting, letter offsets,
//! album stats, and track ID sampling for shuffle-all without sending 50k rows over IPC.

use crate::track_search::{append_search, escape_like};
use crate::{AlbumRecord, Database, StorageError, TrackRecord};
use serde::{Deserialize, Serialize};
use sqlx::sqlite::SqliteArguments;
use sqlx::{Arguments, FromRow, Row};
use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

const FORGOTTEN_MIN_PLAYS: i64 = 3;
const FORGOTTEN_MIN_AGE_SECS: i64 = 30 * 24 * 60 * 60;
const SQLITE_IN_CHUNK: usize = 500;
/// Large enough to collect a whole filtered list for the queue in a few calls.
const MAX_PAGE_SIZE: u32 = 5000;
/// The `WHERE` clause of these lists when no other filter is set.
const HISTORY_ONLY: &str = "WHERE t.last_played_at > 0";
const TOP_PLAYED_ONLY: &str = "WHERE t.play_count > 0";
const TOP_RATED_ONLY: &str = "WHERE t.rating >= 4";
/// Year of a track: its own tag, else its album's.
const YEAR_SQL: &str = "COALESCE(NULLIF(t.year, 0), NULLIF(a.year, 0))";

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

/// SQL for the group a track belongs to, as text.
fn group_key_sql(group_by: Option<&str>) -> Option<String> {
    match group_by? {
        "album" => Some("COALESCE(CAST(t.album_id AS TEXT), '')".to_string()),
        "artist" => Some("TRIM(t.artist)".to_string()),
        "year" => Some(format!("COALESCE(CAST({YEAR_SQL} AS TEXT), '')")),
        _ => None,
    }
}

/// Album row enriched with SQLite-aggregated track stats for paginated Album Grid rendering.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AlbumWithStatsRecord {
    #[serde(flatten)]
    pub album: AlbumRecord,
    pub track_count: i64,
    pub duration_ms: i64,
    pub min_year: Option<i64>,
    pub format: String,
    pub hi_res: bool,
    pub play_count: i64,
    pub heard_count: i64,
}

fn unix_now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// The `WHERE` clause of the query and its arguments, for [`from_sql`].
fn where_sql(
    q: &LibraryTrackQuery,
    scope: &QueryScope,
    now_secs: i64,
) -> (String, SqliteArguments<'static>) {
    let mut clauses: Vec<String> = Vec::new();
    let mut args = SqliteArguments::default();
    append_filters(&mut clauses, &mut args, q, scope, now_secs);
    if clauses.is_empty() && !q.hide_duplicates {
        return (String::new(), args);
    }
    let filters = if clauses.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", clauses.join(" AND "))
    };
    if !q.hide_duplicates {
        return (filters, args);
    }
    // The first copy among the matches, so a filter never hides a track because of a copy that it
    // leaves out itself.
    let from = from_sql(&[&filters]);
    let first_copies = format!(
        "WHERE t.id IN (SELECT MIN(t.id) {from} {filters} \
         GROUP BY LOWER(TRIM(t.title)), LOWER(TRIM(t.artist)), ROUND(t.duration_ms / 1000.0))"
    );
    (first_copies, args)
}

/// `FROM tracks t`, with the albums only when one of the `parts` reads a column of theirs.
fn from_sql(parts: &[&str]) -> &'static str {
    let reads_album = parts.iter().any(|sql| {
        sql.match_indices("a.")
            .any(|(at, _)| !sql[..at].ends_with(|c: char| c.is_ascii_alphanumeric() || c == '_'))
    });
    if reads_album {
        "FROM tracks t LEFT JOIN albums a ON a.id = t.album_id"
    } else {
        "FROM tracks t"
    }
}

/// `FROM` clause of one page. SQLite does not count on stopping after the page, so for a long list
/// it would rather sort every track than follow the index of the sort column. When nothing narrows
/// the list, that index is always the better way, so it is named here.
fn page_from_sql(q: &LibraryTrackQuery, filter_sql: &str, parts: &[&str]) -> String {
    let from = from_sql(parts);
    let descending = q.sort_order.eq_ignore_ascii_case("desc");
    let index = match (q.sort_field.trim(), filter_sql) {
        _ if q.group_by.is_some() => None,
        ("title", "") => Some("idx_tracks_title_nocase"),
        ("artist", "") => Some("idx_tracks_artist_nocase"),
        ("plays", "") => Some("idx_tracks_play_count"),
        ("added", "") => Some("idx_tracks_added_at"),
        ("duration", "") => Some("idx_tracks_totals"),
        // Ascending, the tracks without a value go last, which is not the order of the index.
        ("last_played", "") if descending => Some("idx_tracks_last_played"),
        ("rating", "") if descending => Some("idx_tracks_rating"),
        // Lists that are sorted by the column they are chosen by.
        ("" | "default", HISTORY_ONLY) => Some("idx_tracks_last_played"),
        ("" | "default", TOP_PLAYED_ONLY) => Some("idx_tracks_play_count"),
        ("" | "default", TOP_RATED_ONLY) => Some("idx_tracks_rating"),
        _ => None,
    };
    match index {
        Some(index) => from.replacen("tracks t", &format!("tracks t INDEXED BY {index}"), 1),
        None => from.to_string(),
    }
}

fn append_filters(
    clauses: &mut Vec<String>,
    args: &mut SqliteArguments<'_>,
    q: &LibraryTrackQuery,
    scope: &QueryScope,
    now_secs: i64,
) {
    if let Some(fmt) = q
        .format_filter
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
    {
        match fmt.to_ascii_lowercase().as_str() {
            "lossless" => {
                clauses.push(
                    "(t.format LIKE '%flac%' OR t.format LIKE '%wav%' OR t.format LIKE '%alac%' OR t.bit_depth >= 16)".to_string(),
                );
            }
            other => {
                clauses.push("t.format LIKE ? ESCAPE '\\'".to_string());
                let _ = args.add(escape_like(other));
            }
        }
    }

    if let Some(ids) = &scope.smart_ids {
        clauses.push("t.id IN (SELECT value FROM json_each(?))".to_string());
        let _ = args.add(json_array(ids));
    } else if let Some(smart) = q
        .smart_filter
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
    {
        match smart {
            "favorites" => clauses.push("t.is_favorite = 1".to_string()),
            "history" => clauses.push("t.last_played_at > 0".to_string()),
            "top_played" => clauses.push("t.play_count > 0".to_string()),
            "hires" => clauses.push("(t.bit_depth >= 24 OR t.sample_rate >= 88200)".to_string()),
            "forgotten" => {
                clauses.push(format!(
                    "(t.play_count >= {FORGOTTEN_MIN_PLAYS} AND (t.last_played_at IS NULL OR t.last_played_at = 0 OR (? - t.last_played_at) >= {FORGOTTEN_MIN_AGE_SECS}))"
                ));
                let _ = args.add(now_secs);
            }
            "high_bpm" => clauses.push("t.bpm >= 130".to_string()),
            "top_rated" => clauses.push("t.rating >= 4".to_string()),
            "downloaded" => clauses.push("t.source = 'ytdlp'".to_string()),
            _ => {}
        }
    }

    if let Some(ff) = q
        .facet_format
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        clauses.push("t.format = ? COLLATE NOCASE".to_string());
        let _ = args.add(ff.to_string());
    }
    if let Some(fa) = q
        .facet_artist
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        clauses.push("TRIM(t.artist) = ?".to_string());
        let _ = args.add(fa.to_string());
    }
    if let Some(fc) = q
        .facet_composer
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        clauses.push(semicolon_tag_match_sql("t.composer"));
        let _ = args.add(escape_like(&format!(";{fc};")));
    }
    if let Some(album_id) = q.facet_album_id {
        clauses.push("t.album_id = ?".to_string());
        let _ = args.add(album_id);
    }
    if let Some(genre) = q
        .facet_genre
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        clauses.push(semicolon_tag_match_sql("t.genre"));
        let _ = args.add(escape_like(&format!(";{genre};")));
    }
    if let Some(decade) = q.decade {
        clauses.push(format!("{YEAR_SQL} BETWEEN ? AND ?"));
        let _ = args.add(decade);
        let _ = args.add(decade + 9);
    }
    if let Some(min_rating) = q.min_rating.filter(|r| *r > 0) {
        clauses.push("t.rating >= ?".to_string());
        let _ = args.add(min_rating);
    }
    // A track without a tempo is outside every range, also one that only has an upper end.
    if q.min_bpm.is_some() || q.max_bpm.is_some() {
        clauses.push("t.bpm > 0".to_string());
    }
    if let Some(min_bpm) = q.min_bpm {
        clauses.push("t.bpm >= ?".to_string());
        let _ = args.add(min_bpm);
    }
    if let Some(max_bpm) = q.max_bpm {
        clauses.push("t.bpm < ?".to_string());
        let _ = args.add(max_bpm);
    }
    if let Some(spellings) = &scope.key_spellings {
        if spellings.is_empty() {
            clauses.push("1 = 0".to_string());
        } else {
            let placeholders = vec!["?"; spellings.len()].join(", ");
            clauses.push(format!("t.initial_key IN ({placeholders})"));
            for spelling in spellings {
                let _ = args.add(spelling.clone());
            }
        }
    }
    if let (Some(key_sql), Some(group_key)) =
        (group_key_sql(q.group_by.as_deref()), q.group_key.as_deref())
    {
        clauses.push(format!("{key_sql} = ?"));
        let _ = args.add(group_key.to_string());
    }

    if let Some(search) = q.search.as_deref() {
        append_search(clauses, args, search);
    }
}

/// Matches a single semicolon-delimited tag token, normalizing leading/trailing whitespace and
/// spaces on either side of `;` so tags like `" Rock ;  Pop "` match the same tokens as JS `splitTagValues`.
fn semicolon_tag_match_sql(col: &str) -> String {
    format!(
        "(';' || REPLACE(REPLACE(REPLACE(REPLACE(TRIM(COALESCE({col}, '')), ' ;', ';'), ' ;', ';'), '; ', ';'), '; ', ';') || ';') LIKE ? ESCAPE '\\'"
    )
}

/// A JSON array for `json_each`.
fn json_array<T: Serialize>(items: &[T]) -> String {
    serde_json::to_string(items).unwrap_or_else(|_| "[]".to_string())
}

/// Order of the page and, for an alphabetical list, the column the A–Z rail reads. In a grouped list
/// the groups come first (albums and artists A to Z, newest year first) and the sort applies inside.
fn order_by_sql(q: &LibraryTrackQuery, scope: &QueryScope) -> (String, Option<&'static str>) {
    let (order, letter_col) = track_order_sql(q, scope);
    let group_order = match q.group_by.as_deref() {
        Some("album") => {
            "(a.title IS NULL OR TRIM(a.title) = '') ASC, a.title COLLATE NOCASE ASC, t.album_id ASC"
                .to_string()
        }
        Some("artist") => "TRIM(t.artist) COLLATE NOCASE ASC, TRIM(t.artist) ASC".to_string(),
        Some("year") => format!("({YEAR_SQL} IS NULL) ASC, {YEAR_SQL} DESC"),
        _ => return (order, letter_col),
    };
    (format!("{group_order}, {order}"), None)
}

/// Orders by `column` with the tracks that have no value (NULL or 0) last. Descending they are last
/// by themselves, and without a condition in front SQLite can read the rows from an index.
fn unset_last(column: &str, dir: &str) -> String {
    if dir == "DESC" {
        return format!("{column} DESC");
    }
    format!("({column} IS NULL OR {column} <= 0) ASC, {column} ASC")
}

fn camelot_rank_case_sql(ranks: &[(String, i64)]) -> Option<String> {
    if ranks.is_empty() {
        return None;
    }
    let mut sql = String::from("CASE t.initial_key");
    for (spelling, rank) in ranks {
        let escaped = spelling.replace('\'', "''");
        sql.push_str(&format!(" WHEN '{escaped}' THEN {rank}"));
    }
    sql.push_str(" END");
    Some(sql)
}

fn track_order_sql(q: &LibraryTrackQuery, scope: &QueryScope) -> (String, Option<&'static str>) {
    let dir = if q.sort_order.eq_ignore_ascii_case("desc") {
        "DESC"
    } else {
        "ASC"
    };
    let tie = "COALESCE(NULLIF(TRIM(t.album_artist), ''), a.album_artist, '') COLLATE NOCASE ASC, COALESCE(a.title, '') COLLATE NOCASE ASC, COALESCE(t.disc_no, 0) ASC, COALESCE(t.track_no, 0) ASC, t.title COLLATE NOCASE ASC, t.id ASC";
    let field = q.sort_field.trim();
    if field.is_empty() || field == "default" {
        match q.smart_filter.as_deref() {
            Some("history") => {
                return (
                    format!("t.last_played_at {}, {tie}", flip_dir(dir, true)),
                    None,
                );
            }
            Some("top_played") => {
                return (format!("t.play_count {}, {tie}", flip_dir(dir, true)), None);
            }
            Some("top_rated") => {
                return (format!("t.rating {}, {tie}", flip_dir(dir, true)), None);
            }
            Some("high_bpm") => {
                return (format!("t.bpm {}, {tie}", flip_dir(dir, true)), None);
            }
            // Inside a group, the default order is the running order of its albums.
            _ if group_key_sql(q.group_by.as_deref()).is_some() => return (tie.to_string(), None),
            _ => {
                return (
                    format!("t.artist COLLATE NOCASE {dir}, t.album_id {dir}, t.track_no {dir}, t.title COLLATE NOCASE {dir}, t.id {dir}"),
                    Some("t.artist"),
                );
            }
        }
    }

    match field {
        "title" => (
            format!("t.title COLLATE NOCASE {dir}, {tie}"),
            Some("t.title"),
        ),
        "artist" => (
            format!("t.artist COLLATE NOCASE {dir}, {tie}"),
            Some("t.artist"),
        ),
        "album" => (
            format!("(a.title IS NULL OR TRIM(a.title) = '') ASC, a.title COLLATE NOCASE {dir}, {tie}"),
            None,
        ),
        "album_artist" => (
            format!("(COALESCE(NULLIF(TRIM(t.album_artist), ''), NULLIF(TRIM(a.album_artist), '')) IS NULL) ASC, COALESCE(NULLIF(TRIM(t.album_artist), ''), a.album_artist) COLLATE NOCASE {dir}, {tie}"),
            None,
        ),
        "genre" => (
            format!("(t.genre IS NULL OR TRIM(t.genre) = '') ASC, t.genre COLLATE NOCASE {dir}, {tie}"),
            None,
        ),
        "composer" => (
            format!("(t.composer IS NULL OR TRIM(t.composer) = '') ASC, t.composer COLLATE NOCASE {dir}, {tie}"),
            None,
        ),
        "year" => (
            format!("({YEAR_SQL} IS NULL) ASC, {YEAR_SQL} {dir}, {tie}"),
            None,
        ),
        "track_no" => (
            format!("(t.track_no IS NULL) ASC, COALESCE(t.disc_no, 0) {dir}, COALESCE(t.track_no, 0) {dir}, {tie}"),
            None,
        ),
        "duration" => (format!("t.duration_ms {dir}, {tie}"), None),
        "format" => (
            format!("t.format COLLATE NOCASE {dir}, {tie}"),
            None,
        ),
        "quality" => (
            format!("COALESCE(t.bit_depth, 0) {dir}, t.sample_rate {dir}, t.format COLLATE NOCASE {dir}, {tie}"),
            None,
        ),
        "bitrate" => (
            format!("(t.file_size <= 0 OR t.duration_ms <= 0) ASC, (CAST(t.file_size AS REAL) * 8.0 / NULLIF(t.duration_ms, 0)) {dir}, {tie}"),
            None,
        ),
        "bpm" => (
            format!("{}, {tie}", unset_last("t.bpm", dir)),
            None,
        ),
        "key" => {
            let expr = match camelot_rank_case_sql(&scope.key_ranks) {
                Some(rank_sql) => format!(
                    "({rank_sql} IS NULL) ASC, {rank_sql} {dir}, (t.initial_key IS NULL OR TRIM(t.initial_key) = '') ASC, t.initial_key COLLATE NOCASE {dir}, {tie}"
                ),
                None => format!(
                    "(t.initial_key IS NULL OR TRIM(t.initial_key) = '') ASC, t.initial_key COLLATE NOCASE {dir}, {tie}"
                ),
            };
            (expr, None)
        }
        "plays" => (format!("t.play_count {dir}, {tie}"), None),
        "play_time" => (format!("COALESCE(t.total_play_time_ms, 0) {dir}, {tie}"), None),
        "last_played" => (
            format!("{}, {tie}", unset_last("t.last_played_at", dir)),
            None,
        ),
        "rating" => (
            format!("{}, {tie}", unset_last("t.rating", dir)),
            None,
        ),
        "added" => (format!("t.added_at {dir}, {tie}"), None),
        "date" => (format!("t.modified_time {dir}, {tie}"), None),
        "file_size" => (format!("t.file_size {dir}, {tie}"), None),
        _ => (
            format!("t.artist COLLATE NOCASE {dir}, t.album_id {dir}, t.track_no {dir}, t.title COLLATE NOCASE {dir}, t.id {dir}"),
            Some("t.artist"),
        ),
    }
}

fn flip_dir(dir: &str, default_desc: bool) -> &'static str {
    let is_desc = dir == "DESC";
    if default_desc ^ is_desc {
        "DESC"
    } else {
        "ASC"
    }
}

fn forgotten_gem_score(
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

    /// Lists every album with SQLite-aggregated track stats in a single query.
    pub async fn list_albums_with_stats(&self) -> Result<Vec<AlbumWithStatsRecord>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT
                a.id, a.title, a.album_artist, a.year, a.cover_path, a.release_mbid, a.remote_cover_url,
                COUNT(t.id) AS track_count,
                COALESCE(SUM(t.duration_ms), 0) AS duration_ms,
                MIN(CASE WHEN t.year IS NOT NULL AND t.year > 0 THEN t.year END) AS min_year,
                COALESCE(MAX(t.format), '') AS format,
                MAX(CASE WHEN COALESCE(t.bit_depth, 0) >= 24 OR COALESCE(t.sample_rate, 0) >= 88200 THEN 1 ELSE 0 END) AS hi_res,
                COALESCE(SUM(COALESCE(t.play_count, 0)), 0) AS play_count,
                SUM(CASE WHEN COALESCE(t.play_count, 0) > 0 THEN 1 ELSE 0 END) AS heard_count
            FROM albums a
            LEFT JOIN tracks t ON t.album_id = a.id
            GROUP BY a.id
            ORDER BY a.album_artist COLLATE NOCASE, a.year, a.title COLLATE NOCASE;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        Ok(rows
            .into_iter()
            .map(|r| AlbumWithStatsRecord {
                album: AlbumRecord {
                    id: r.get("id"),
                    title: r.get("title"),
                    album_artist: r.get("album_artist"),
                    year: r.get("year"),
                    cover_path: r.get("cover_path"),
                    release_mbid: r.get("release_mbid"),
                    remote_cover_url: r.get("remote_cover_url"),
                },
                track_count: r.get("track_count"),
                duration_ms: r.get("duration_ms"),
                min_year: r.get("min_year"),
                format: r.get("format"),
                hi_res: r.get::<i64, _>("hi_res") != 0,
                play_count: r.get("play_count"),
                heard_count: r.get("heard_count"),
            })
            .collect())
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
            sqlx::query_as_with(&count_sql, count_args)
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
        let rows = sqlx::query_with(&page_sql, page_args)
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
            sqlx::query_as_with::<_, (String, i64, i64), _>(&sql, args)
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
        let rows = sqlx::query_with(&sql, args).fetch_all(&self.pool).await?;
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

    async fn query_custom_ranked_page(
        &self,
        q: &LibraryTrackQuery,
        scope: &QueryScope,
        summary: LibrarySummary,
        page_size: u32,
        now_secs: i64,
    ) -> Result<LibraryTrackPage, StorageError> {
        let (filter_sql, args) = where_sql(q, scope, now_secs);
        let sql = format!(
            "SELECT t.id, t.play_count, t.last_played_at, t.is_favorite, t.rating, t.duration_ms, t.file_size \
             {} {filter_sql};",
            from_sql(&[&filter_sql])
        );
        let rows = sqlx::query_with(&sql, args).fetch_all(&self.pool).await?;

        let total_duration_ms = rows.iter().map(|r| r.get::<i64, _>("duration_ms")).sum();
        let total_size_bytes = rows.iter().map(|r| r.get::<i64, _>("file_size")).sum();
        let mut ranked_ids: Vec<i64> = if let Some(ids) = &scope.smart_ids {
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
            ranked_ids.reverse();
        }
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
                let placeholders = std::iter::repeat_n("?", chunk.len())
                    .collect::<Vec<_>>()
                    .join(", ");
                let fetch_sql = format!("SELECT * FROM tracks WHERE id IN ({placeholders});");
                let mut fq = sqlx::query_as::<_, TrackRecord>(&fetch_sql);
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
        let ids: Vec<i64> = sqlx::query_scalar_with(&sql, args)
            .fetch_all(&self.pool)
            .await?;
        Ok(ids)
    }
}

#[cfg(test)]
#[path = "library_query_test.rs"]
mod tests;
