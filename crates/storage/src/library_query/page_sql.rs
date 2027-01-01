//! The SQL that reads one page of the library, and the index it follows.

use super::LibraryTrackQuery;
use super::builder::{HIGH_BPM, HISTORY, TOP_PLAYED, TOP_RATED, from_sql, sort_dir};

/// From this many skipped rows on, a page is picked by id first. See [`page_sql`].
const DEEP_PAGE_OFFSET: i64 = 500;

/// The query of one page. It binds the arguments of the filter, then the page size and the offset.
///
/// SQLite reads whole rows also for the tracks it skips. A page far down the list therefore picks
/// its ids first and reads only those rows, unless the order follows an index of its own.
pub(super) fn page_sql(
    q: &LibraryTrackQuery,
    filter_sql: &str,
    order_sql: &str,
    key_column: &str,
    offset: i64,
) -> String {
    let index = sort_index(q, filter_sql);
    let page_from = |parts: &[&str]| {
        let from = from_sql(parts);
        match index {
            Some(index) => from.replacen("tracks t", &format!("tracks t INDEXED BY {index}"), 1),
            None => from.to_string(),
        }
    };
    if offset < DEEP_PAGE_OFFSET || index.is_some() {
        let from = page_from(&[key_column, filter_sql, order_sql]);
        return format!(
            "SELECT t.*{key_column} {from} {filter_sql} ORDER BY {order_sql} LIMIT ? OFFSET ?;"
        );
    }
    // Every order ends with the id, so sorting the picked rows again gives the same sequence.
    format!(
        "SELECT t.*{key_column} {} WHERE t.id IN \
         (SELECT t.id {} {filter_sql} ORDER BY {order_sql} LIMIT ? OFFSET ?) ORDER BY {order_sql};",
        from_sql(&[key_column, order_sql]),
        page_from(&[filter_sql, order_sql]),
    )
}

/// The index a page has to follow. SQLite does not count on stopping after the page, so for a long
/// list it would rather sort every track than follow the index of the sort column. When nothing
/// narrows the list, that index is always the better way, so it is named.
fn sort_index(q: &LibraryTrackQuery, filter_sql: &str) -> Option<&'static str> {
    if q.group_by.is_some() {
        return None;
    }
    let descending = sort_dir(q) == "DESC";
    let condition = filter_sql.strip_prefix("WHERE ").unwrap_or_default();
    match (q.sort_field.trim(), condition) {
        ("title", "") => Some("idx_tracks_title_nocase"),
        ("artist", "") => Some("idx_tracks_artist_nocase"),
        ("plays", "") => Some("idx_tracks_play_count"),
        ("added", "") => Some("idx_tracks_added_at"),
        ("duration", "") => Some("idx_tracks_totals"),
        ("date", "") => Some("idx_tracks_modified_time"),
        ("file_size", "") => Some("idx_tracks_file_size"),
        ("play_time", "") => Some("idx_tracks_play_time"),
        // Ascending, the tracks without a value go last, which is not the order of the index.
        ("last_played", "") if descending => Some("idx_tracks_last_played"),
        ("rating", "") if descending => Some("idx_tracks_rating"),
        ("bpm", "") if descending => Some("idx_tracks_bpm"),
        // Lists that are sorted by the column they are chosen by.
        ("" | "default", HISTORY) => Some("idx_tracks_last_played"),
        ("" | "default", TOP_PLAYED) => Some("idx_tracks_play_count"),
        ("" | "default", TOP_RATED) => Some("idx_tracks_rating"),
        ("" | "default", HIGH_BPM) => Some("idx_tracks_bpm"),
        _ => None,
    }
}
