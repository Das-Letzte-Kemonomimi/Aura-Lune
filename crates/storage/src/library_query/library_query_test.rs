//! What SQLite does with the queries the builder writes, on a library with statistics.

use super::*;

async fn library() -> Database {
    let db = Database::new_in_memory().await.unwrap();
    sqlx::query(
        "INSERT INTO albums (id, title, album_artist)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300)
         SELECT i, 'Album ' || i, 'Artist ' || (i % 60) FROM n;
         INSERT INTO tracks (path, title, artist, album_artist, album_id, track_no, duration_ms, format,
                             sample_rate, channels, file_size, modified_time, play_count,
                             last_played_at, rating, is_favorite, added_at, bpm)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
         SELECT '/music/' || i || '.flac', 'Song ' || i, 'Artist ' || (i % 60),
                'Artist ' || (i % 60), 1 + i % 300, i % 12, 1000 * i,
                CASE i % 3 WHEN 0 THEN 'FLAC' ELSE 'MP3' END, 44100, 2, i, i, i % 50,
                CASE WHEN i % 40 = 0 THEN i END, CASE WHEN i % 100 = 0 THEN 5 ELSE 0 END,
                i % 200 = 0, i, i % 180
         FROM n;
         ANALYZE;",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    db
}

fn query(change: impl FnOnce(&mut LibraryTrackQuery)) -> LibraryTrackQuery {
    let mut q = LibraryTrackQuery::default();
    change(&mut q);
    q
}

/// The plan of the first page of `q`.
async fn plan(db: &Database, q: &LibraryTrackQuery) -> String {
    let scope = db.resolve_scope(q, 10_000).await.unwrap();
    let (filter_sql, args) = where_sql(q, &scope, 10_000);
    let (order_sql, _) = order_by_sql(q, &scope);
    let from = page_from_sql(q, &filter_sql, &[&filter_sql, &order_sql]);
    let sql = format!(
        "EXPLAIN QUERY PLAN SELECT t.* {from} {filter_sql} ORDER BY {order_sql} LIMIT 100;"
    );
    let steps: Vec<String> = sqlx::query_with(sqlx::AssertSqlSafe(sql), args)
        .fetch_all(&db.pool)
        .await
        .unwrap()
        .iter()
        .map(|row| row.get("detail"))
        .collect();
    steps.join("\n")
}

#[tokio::test]
async fn sorting_and_filtering_use_the_indexes() {
    let db = library().await;
    let sorted = |field: &str, order: &str| {
        query(|q| {
            q.sort_field = field.to_string();
            q.sort_order = order.to_string();
        })
    };
    let smart = |filter: &str| query(|q| q.smart_filter = Some(filter.to_string()));
    for (q, index) in [
        (sorted("", "asc"), "idx_tracks_artist_nocase"),
        (sorted("", "desc"), "idx_tracks_artist_nocase"),
        (sorted("title", "asc"), "idx_tracks_title_nocase"),
        (sorted("artist", "desc"), "idx_tracks_artist_nocase"),
        (sorted("duration", "asc"), "idx_tracks_totals"),
        (sorted("plays", "desc"), "idx_tracks_play_count"),
        (sorted("last_played", "desc"), "idx_tracks_last_played"),
        (sorted("added", "desc"), "idx_tracks_added_at"),
        (sorted("rating", "desc"), "idx_tracks_rating"),
        (smart("history"), "idx_tracks_last_played"),
        (smart("top_played"), "idx_tracks_play_count"),
        (smart("top_rated"), "idx_tracks_rating"),
        (smart("favorites"), "idx_tracks_favorite_only"),
        (query(|q| q.facet_album_id = Some(7)), "idx_tracks_album_id"),
    ] {
        let plan = plan(&db, &q).await;
        assert!(plan.contains(index), "{q:?} does not use {index}:\n{plan}");
    }
}

#[tokio::test]
async fn the_default_order_needs_no_sorting() {
    let db = library().await;
    let plan = plan(&db, &LibraryTrackQuery::default()).await;
    assert!(!plan.contains("TEMP B-TREE"), "{plan}");
}

#[tokio::test]
async fn text_is_looked_up_in_the_search_index() {
    let db = library().await;
    let search = |text: &str| query(|q| q.search = Some(text.to_string()));
    for text in ["song 12", "artist:artist", "title:song path:music"] {
        let plan = plan(&db, &search(text)).await;
        assert!(plan.contains("tracks_fts"), "{text}:\n{plan}");
    }
    let short = plan(&db, &search("so")).await;
    assert!(!short.contains("tracks_fts"), "{short}");
}

#[tokio::test]
async fn totals_do_not_read_the_tracks() {
    let db = library().await;
    for sql in [
        "SELECT COUNT(*), SUM(duration_ms) FROM tracks",
        "SELECT COUNT(*), SUM(t.duration_ms), SUM(t.file_size) FROM tracks t",
    ] {
        let detail: String = sqlx::query(sqlx::AssertSqlSafe(format!("EXPLAIN QUERY PLAN {sql};")))
            .fetch_one(&db.pool)
            .await
            .unwrap()
            .get("detail");
        assert!(
            detail.contains("COVERING INDEX idx_tracks_totals"),
            "{detail}"
        );
    }
}

#[test]
fn albums_are_joined_only_when_something_reads_them() {
    assert!(!from_sql(&["WHERE t.bpm > 0", "schema.x"]).contains("albums"));
    assert!(from_sql(&["", "COALESCE(a.title, '')"]).contains("albums"));
    assert!(from_sql(&["a.year DESC"]).contains("albums"));
}
