//! Writes the SQL of a library query: its tables, filters and order.

use super::ranking::{FORGOTTEN_MIN_AGE_SECS, FORGOTTEN_MIN_PLAYS};
use super::{LibraryTrackQuery, QueryScope};
use crate::sql_helpers::{FIRST_ARTIST, HAS_ARTIST};
use crate::track_search::{append_search, escape_like};
use serde::Serialize;
use sqlx::Arguments;
use sqlx::sqlite::SqliteArguments;

/// The `WHERE` clause of these lists when no other filter is set.
pub(super) const HISTORY_ONLY: &str = "WHERE t.last_played_at > 0";

pub(super) const TOP_PLAYED_ONLY: &str = "WHERE t.play_count > 0";

pub(super) const TOP_RATED_ONLY: &str = "WHERE t.rating >= 4";

/// Year of a track: its own tag, else its album's.
pub(super) const YEAR_SQL: &str = "COALESCE(NULLIF(t.year, 0), NULLIF(a.year, 0))";

/// SQL for the group a track belongs to, as text.
pub(super) fn group_key_sql(group_by: Option<&str>) -> Option<String> {
    match group_by? {
        "album" => Some("COALESCE(CAST(t.album_id AS TEXT), '')".to_string()),
        "artist" => Some(FIRST_ARTIST.to_string()),
        "year" => Some(format!("COALESCE(CAST({YEAR_SQL} AS TEXT), '')")),
        _ => None,
    }
}

/// The `WHERE` clause of the query and its arguments, for [`from_sql`].
pub(super) fn where_sql(
    q: &LibraryTrackQuery,
    scope: &QueryScope,
    now_secs: i64,
) -> (String, SqliteArguments) {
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
pub(super) fn from_sql(parts: &[&str]) -> &'static str {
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
pub(super) fn page_from_sql(q: &LibraryTrackQuery, filter_sql: &str, parts: &[&str]) -> String {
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

pub(super) fn append_filters(
    clauses: &mut Vec<String>,
    args: &mut SqliteArguments,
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
        clauses.push(HAS_ARTIST.to_string());
        let _ = args.add(fa.to_string());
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
pub(super) fn semicolon_tag_match_sql(col: &str) -> String {
    format!(
        "(';' || REPLACE(REPLACE(REPLACE(REPLACE(TRIM(COALESCE({col}, '')), ' ;', ';'), ' ;', ';'), '; ', ';'), '; ', ';') || ';') LIKE ? ESCAPE '\\'"
    )
}

/// A JSON array for `json_each`.
pub(super) fn json_array<T: Serialize>(items: &[T]) -> String {
    serde_json::to_string(items).unwrap_or_else(|_| "[]".to_string())
}

/// Order of the page and, for an alphabetical list, the column the A–Z rail reads. In a grouped list
/// the groups come first (albums and artists A to Z, newest year first) and the sort applies inside.
pub(super) fn order_by_sql(
    q: &LibraryTrackQuery,
    scope: &QueryScope,
) -> (String, Option<&'static str>) {
    let (order, letter_col) = track_order_sql(q, scope);
    let group_order = match q.group_by.as_deref() {
        Some("album") => {
            "(a.title IS NULL OR TRIM(a.title) = '') ASC, a.title COLLATE NOCASE ASC, t.album_id ASC"
                .to_string()
        }
        Some("artist") => format!("{FIRST_ARTIST} COLLATE NOCASE ASC, {FIRST_ARTIST} ASC"),
        Some("year") => format!("({YEAR_SQL} IS NULL) ASC, {YEAR_SQL} DESC"),
        _ => return (order, letter_col),
    };
    (format!("{group_order}, {order}"), None)
}

/// Orders by `column` with the tracks that have no value (NULL or 0) last. Descending they are last
/// by themselves, and without a condition in front SQLite can read the rows from an index.
pub(super) fn unset_last(column: &str, dir: &str) -> String {
    if dir == "DESC" {
        return format!("{column} DESC");
    }
    format!("({column} IS NULL OR {column} <= 0) ASC, {column} ASC")
}

pub(super) fn camelot_rank_case_sql(ranks: &[(String, i64)]) -> Option<String> {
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

pub(super) fn track_order_sql(
    q: &LibraryTrackQuery,
    scope: &QueryScope,
) -> (String, Option<&'static str>) {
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
                    format!(
                        "t.artist COLLATE NOCASE {dir}, t.album_id {dir}, t.track_no {dir}, t.title COLLATE NOCASE {dir}, t.id {dir}"
                    ),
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
            format!(
                "(a.title IS NULL OR TRIM(a.title) = '') ASC, a.title COLLATE NOCASE {dir}, {tie}"
            ),
            None,
        ),
        "album_artist" => (
            format!(
                "(COALESCE(NULLIF(TRIM(t.album_artist), ''), NULLIF(TRIM(a.album_artist), '')) IS NULL) ASC, COALESCE(NULLIF(TRIM(t.album_artist), ''), a.album_artist) COLLATE NOCASE {dir}, {tie}"
            ),
            None,
        ),
        "genre" => (
            format!(
                "(t.genre IS NULL OR TRIM(t.genre) = '') ASC, t.genre COLLATE NOCASE {dir}, {tie}"
            ),
            None,
        ),
        "composer" => (
            format!(
                "(t.composer IS NULL OR TRIM(t.composer) = '') ASC, t.composer COLLATE NOCASE {dir}, {tie}"
            ),
            None,
        ),
        "year" => (
            format!("({YEAR_SQL} IS NULL) ASC, {YEAR_SQL} {dir}, {tie}"),
            None,
        ),
        "track_no" => (
            format!(
                "(t.track_no IS NULL) ASC, COALESCE(t.disc_no, 0) {dir}, COALESCE(t.track_no, 0) {dir}, {tie}"
            ),
            None,
        ),
        "duration" => (format!("t.duration_ms {dir}, {tie}"), None),
        "format" => (format!("t.format COLLATE NOCASE {dir}, {tie}"), None),
        "quality" => (
            format!(
                "COALESCE(t.bit_depth, 0) {dir}, t.sample_rate {dir}, t.format COLLATE NOCASE {dir}, {tie}"
            ),
            None,
        ),
        "bitrate" => (
            format!(
                "(t.file_size <= 0 OR t.duration_ms <= 0) ASC, (CAST(t.file_size AS REAL) * 8.0 / NULLIF(t.duration_ms, 0)) {dir}, {tie}"
            ),
            None,
        ),
        "bpm" => (format!("{}, {tie}", unset_last("t.bpm", dir)), None),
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
        "play_time" => (
            format!("COALESCE(t.total_play_time_ms, 0) {dir}, {tie}"),
            None,
        ),
        "last_played" => (
            format!("{}, {tie}", unset_last("t.last_played_at", dir)),
            None,
        ),
        "rating" => (format!("{}, {tie}", unset_last("t.rating", dir)), None),
        "added" => (format!("t.added_at {dir}, {tie}"), None),
        "date" => (format!("t.modified_time {dir}, {tie}"), None),
        "file_size" => (format!("t.file_size {dir}, {tie}"), None),
        _ => (
            format!(
                "t.artist COLLATE NOCASE {dir}, t.album_id {dir}, t.track_no {dir}, t.title COLLATE NOCASE {dir}, t.id {dir}"
            ),
            Some("t.artist"),
        ),
    }
}

pub(super) fn flip_dir(dir: &str, default_desc: bool) -> &'static str {
    let is_desc = dir == "DESC";
    if default_desc ^ is_desc {
        "DESC"
    } else {
        "ASC"
    }
}
