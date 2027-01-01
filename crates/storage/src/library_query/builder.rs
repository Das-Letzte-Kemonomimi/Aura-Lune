//! Writes the SQL of a library query: its tables, filters and order.

use super::ranking::{FORGOTTEN_MIN_AGE_SECS, FORGOTTEN_MIN_PLAYS};
use super::{LibraryTrackQuery, QueryScope};
use crate::sql_helpers::{FIRST_ARTIST, HAS_ARTIST};
use crate::track_search::{append_search, escape_like};
use serde::Serialize;
use sqlx::sqlite::{Sqlite, SqliteArguments};
use sqlx::{Arguments, Encode, Type};

/// The conditions of the lists that have an index of their own, see [`super::page_sql`].
pub(super) const HISTORY: &str = "t.last_played_at > 0";
pub(super) const TOP_PLAYED: &str = "t.play_count > 0";
pub(super) const TOP_RATED: &str = "t.rating >= 4";
pub(super) const HIGH_BPM: &str = "t.bpm >= 130";

/// Year of a track: its own tag, else its album's.
pub(super) const YEAR_SQL: &str = "COALESCE(NULLIF(t.year, 0), NULLIF(a.year, 0))";

/// The conditions of a `WHERE` clause and the values of their `?`, in the same order.
#[derive(Default)]
pub(crate) struct Filters {
    clauses: Vec<String>,
    args: SqliteArguments,
}

impl Filters {
    pub(crate) fn push(&mut self, clause: impl Into<String>) {
        self.clauses.push(clause.into());
    }

    /// Adds a condition together with the values it compares with.
    pub(crate) fn bind<'t, T>(
        &mut self,
        clause: impl Into<String>,
        values: impl IntoIterator<Item = T>,
    ) where
        T: Encode<'t, Sqlite> + Type<Sqlite>,
    {
        self.push(clause);
        for value in values {
            let _ = self.args.add(value);
        }
    }
}

/// The text of a filter, `None` when it is not set.
fn text(value: Option<&String>) -> Option<&str> {
    value
        .map(|text| text.trim())
        .filter(|text| !text.is_empty())
}

pub(super) fn sort_dir(q: &LibraryTrackQuery) -> &'static str {
    if q.sort_order.eq_ignore_ascii_case("desc") {
        "DESC"
    } else {
        "ASC"
    }
}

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
    let Filters { clauses, args } = filters(q, scope, now_secs);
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

fn filters(q: &LibraryTrackQuery, scope: &QueryScope, now_secs: i64) -> Filters {
    let mut filters = Filters::default();
    match text(q.format_filter.as_ref()) {
        None | Some("all") => {}
        Some(format) if format.eq_ignore_ascii_case("lossless") => filters.push(
            "(t.format LIKE '%flac%' OR t.format LIKE '%wav%' OR t.format LIKE '%alac%' \
             OR t.bit_depth >= 16)",
        ),
        Some(format) => filters.bind("t.format LIKE ? ESCAPE '\\'", [escape_like(format)]),
    }

    if let Some(ids) = &scope.smart_ids {
        filters.bind(listed("t.id"), [json_array(ids)]);
    } else {
        append_smart_filter(&mut filters, text(q.smart_filter.as_ref()), now_secs);
    }

    if let Some(format) = text(q.facet_format.as_ref()) {
        filters.bind("t.format = ? COLLATE NOCASE", [format.to_string()]);
    }
    if let Some(artist) = text(q.facet_artist.as_ref()) {
        filters.bind(HAS_ARTIST, [artist.to_string(), artist.to_string()]);
    }
    for (column, tag) in [
        ("t.composer", &q.facet_composer),
        ("t.genre", &q.facet_genre),
    ] {
        if let Some(tag) = text(tag.as_ref()) {
            filters.bind(
                semicolon_tag_match_sql(column),
                [escape_like(&format!(";{tag};"))],
            );
        }
    }
    if let Some(album_id) = q.facet_album_id {
        filters.bind("t.album_id = ?", [album_id]);
    }
    if let Some(decade) = q.decade {
        filters.bind(format!("{YEAR_SQL} BETWEEN ? AND ?"), [decade, decade + 9]);
    }
    if let Some(min_rating) = q.min_rating.filter(|rating| *rating > 0) {
        filters.bind("t.rating >= ?", [min_rating]);
    }
    // A track without a tempo is outside every range, also one that only has an upper end.
    if q.min_bpm.is_some() || q.max_bpm.is_some() {
        filters.push("t.bpm > 0");
    }
    if let Some(min_bpm) = q.min_bpm {
        filters.bind("t.bpm >= ?", [min_bpm]);
    }
    if let Some(max_bpm) = q.max_bpm {
        filters.bind("t.bpm < ?", [max_bpm]);
    }
    if let Some(spellings) = &scope.key_spellings {
        filters.bind(listed("t.initial_key"), [json_array(spellings)]);
    }
    if let (Some(key_sql), Some(group)) = (group_key_sql(q.group_by.as_deref()), &q.group_key) {
        filters.bind(format!("{key_sql} = ?"), [group.clone()]);
    }
    if let Some(search) = text(q.search.as_ref()) {
        append_search(&mut filters, search);
    }
    filters
}

fn append_smart_filter(filters: &mut Filters, smart_filter: Option<&str>, now_secs: i64) {
    match smart_filter {
        Some("favorites") => filters.push("t.is_favorite = 1"),
        Some("history") => filters.push(HISTORY),
        Some("top_played") => filters.push(TOP_PLAYED),
        Some("hires") => filters.push("(t.bit_depth >= 24 OR t.sample_rate >= 88200)"),
        Some("forgotten") => filters.bind(
            format!(
                "(t.play_count >= {FORGOTTEN_MIN_PLAYS} AND (t.last_played_at IS NULL \
                 OR t.last_played_at = 0 OR (? - t.last_played_at) >= {FORGOTTEN_MIN_AGE_SECS}))"
            ),
            [now_secs],
        ),
        Some("high_bpm") => filters.push(HIGH_BPM),
        Some("top_rated") => filters.push(TOP_RATED),
        Some("downloaded") => filters.push("t.source = 'ytdlp'"),
        _ => {}
    }
}

/// Matches a single semicolon-delimited tag token, normalizing leading/trailing whitespace and
/// spaces on either side of `;` so tags like `" Rock ;  Pop "` match the same tokens as
/// `domain::genre::split_genres` gives.
fn semicolon_tag_match_sql(col: &str) -> String {
    format!(
        "(';' || REPLACE(REPLACE(REPLACE(REPLACE(TRIM(COALESCE({col}, '')), \
         ' ;', ';'), ' ;', ';'), '; ', ';'), '; ', ';') || ';') LIKE ? ESCAPE '\\'"
    )
}

/// Whether `column` has one of the values of the [`json_array`] bound to it.
pub(super) fn listed(column: &str) -> String {
    format!("{column} IN (SELECT value FROM json_each(?))")
}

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
fn unset_last(column: &str, dir: &str) -> String {
    if dir == "DESC" {
        return format!("{column} DESC");
    }
    format!("({column} IS NULL OR {column} <= 0) ASC, {column} ASC")
}

/// Orders by a text `column` with the tracks that have none last, in either direction.
fn empty_last(column: &str, dir: &str) -> String {
    format!("({column} IS NULL OR TRIM({column}) = '') ASC, {column} COLLATE NOCASE {dir}")
}

/// Around the Camelot wheel, then the tags that name no key.
fn key_order(ranks: &[(String, i64)], dir: &str) -> String {
    let other = empty_last("t.initial_key", dir);
    if ranks.is_empty() {
        return other;
    }
    let cases: String = ranks
        .iter()
        .map(|(spelling, rank)| format!(" WHEN '{}' THEN {rank}", spelling.replace('\'', "''")))
        .collect();
    let rank = format!("CASE t.initial_key{cases} END");
    format!("({rank} IS NULL) ASC, {rank} {dir}, {other}")
}

/// The order of the tracks inside a group or a list: the sort field, then the running order.
fn track_order_sql(q: &LibraryTrackQuery, scope: &QueryScope) -> (String, Option<&'static str>) {
    const RUNNING_ORDER: &str = "COALESCE(NULLIF(TRIM(t.album_artist), ''), a.album_artist, '') COLLATE NOCASE ASC, \
         COALESCE(a.title, '') COLLATE NOCASE ASC, COALESCE(t.disc_no, 0) ASC, \
         COALESCE(t.track_no, 0) ASC, t.title COLLATE NOCASE ASC, t.id ASC";
    const ALBUM_ARTIST: &str =
        "COALESCE(NULLIF(TRIM(t.album_artist), ''), NULLIF(TRIM(a.album_artist), ''))";

    let dir = sort_dir(q);
    let best_first = if dir == "DESC" { "ASC" } else { "DESC" };
    let is_grouped = group_key_sql(q.group_by.as_deref()).is_some();
    let order = match (q.sort_field.trim(), q.smart_filter.as_deref()) {
        ("" | "default", Some("history")) => format!("t.last_played_at {best_first}"),
        ("" | "default", Some("top_played")) => format!("t.play_count {best_first}"),
        ("" | "default", Some("top_rated")) => format!("t.rating {best_first}"),
        ("" | "default", Some("high_bpm")) => format!("t.bpm {best_first}"),
        // Inside a group, the default order is the running order of its albums.
        ("" | "default", _) if is_grouped => return (RUNNING_ORDER.to_string(), None),
        ("title", _) => {
            let order = format!("t.title COLLATE NOCASE {dir}, {RUNNING_ORDER}");
            return (order, Some("t.title"));
        }
        ("artist", _) => {
            let order = format!("t.artist COLLATE NOCASE {dir}, {RUNNING_ORDER}");
            return (order, Some("t.artist"));
        }
        ("album", _) => empty_last("a.title", dir),
        ("album_artist", _) => {
            format!("({ALBUM_ARTIST} IS NULL) ASC, {ALBUM_ARTIST} COLLATE NOCASE {dir}")
        }
        ("genre", _) => empty_last("t.genre", dir),
        ("composer", _) => empty_last("t.composer", dir),
        ("year", _) => format!("({YEAR_SQL} IS NULL) ASC, {YEAR_SQL} {dir}"),
        ("track_no", _) => format!(
            "(t.track_no IS NULL) ASC, COALESCE(t.disc_no, 0) {dir}, COALESCE(t.track_no, 0) {dir}"
        ),
        ("duration", _) => format!("t.duration_ms {dir}"),
        ("format", _) => format!("t.format COLLATE NOCASE {dir}"),
        ("quality", _) => format!(
            "COALESCE(t.bit_depth, 0) {dir}, t.sample_rate {dir}, t.format COLLATE NOCASE {dir}"
        ),
        ("bitrate", _) => format!(
            "(t.file_size <= 0 OR t.duration_ms <= 0) ASC, \
             (CAST(t.file_size AS REAL) * 8.0 / NULLIF(t.duration_ms, 0)) {dir}"
        ),
        ("bpm", _) => unset_last("t.bpm", dir),
        ("key", _) => key_order(&scope.key_ranks, dir),
        ("plays", _) => format!("t.play_count {dir}"),
        ("play_time", _) => format!("COALESCE(t.total_play_time_ms, 0) {dir}"),
        ("last_played", _) => unset_last("t.last_played_at", dir),
        ("rating", _) => unset_last("t.rating", dir),
        ("added", _) => format!("t.added_at {dir}"),
        ("date", _) => format!("t.modified_time {dir}"),
        ("file_size", _) => format!("t.file_size {dir}"),
        _ => {
            let library_order = format!(
                "t.artist COLLATE NOCASE {dir}, t.album_id {dir}, t.track_no {dir}, \
                 t.title COLLATE NOCASE {dir}, t.id {dir}"
            );
            return (library_order, Some("t.artist"));
        }
    };
    (format!("{order}, {RUNNING_ORDER}"), None)
}
