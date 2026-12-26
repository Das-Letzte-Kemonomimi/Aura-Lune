//! The lookups of one page of results have to stay fast in a large library.

use super::*;

/// Albums, artists, credits and origins in the proportions of a real library.
const LIBRARY_SQL: &str = "
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400)
    INSERT INTO albums (id, title, album_artist) SELECT i, 'Album ' || i, 'Artist ' || i FROM n;
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400)
    INSERT INTO artists (id, name, match_key) SELECT i, 'Artist ' || i, 'artist ' || i FROM n;
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4000)
    INSERT INTO tracks (id, path, title, artist, album_id, duration_ms, format, sample_rate,
                        channels, file_size, modified_time)
    SELECT i, '/music/' || i || '.flac', 'Song ' || i, 'Artist ' || (i % 400 + 1), i % 400 + 1,
           200000, 'FLAC', 44100, 2, 1, 1 FROM n;
    INSERT INTO track_artists (track_id, artist_id, role, position)
    SELECT id, album_id, 'primary', 0 FROM tracks;
    INSERT INTO track_origins (provider_id, scope, external_id, track_id)
    SELECT 'youtube', '', 'video' || id, id FROM tracks WHERE id % 4 = 0;";

/// The tables the plan of `sql` reads from end to end.
async fn full_scans(db: &Database, sql: &'static str, binds: &[&str]) -> Vec<String> {
    let mut query = sqlx::query_as::<_, (i64, i64, i64, String)>(sqlx::AssertSqlSafe(format!(
        "EXPLAIN QUERY PLAN {sql}"
    )));
    for value in binds {
        query = query.bind((*value).to_string());
    }
    let plan = query.fetch_all(db.pool()).await.unwrap();
    assert!(!plan.is_empty());
    plan.into_iter()
        .map(|(_, _, _, detail)| detail)
        .filter(|detail| detail.starts_with("SCAN") && !detail.contains("json_each"))
        .collect()
}

#[tokio::test]
async fn no_lookup_reads_a_whole_table() {
    let db = Database::new_in_memory().await.unwrap();
    sqlx::raw_sql(LIBRARY_SQL).execute(db.pool()).await.unwrap();

    // With and without the statistics that `PRAGMA optimize` gathers.
    for analyze in [false, true] {
        if analyze {
            sqlx::raw_sql("ANALYZE;").execute(db.pool()).await.unwrap();
        }
        for (name, sql, binds) in [
            ("exact", EXACT_SQL, &["youtube", "", r#"["video8"]"#][..]),
            ("origin", ORIGIN_SQL, &["youtube", "", r#"["video8"]"#][..]),
            (
                "songs",
                CANDIDATES_SQL,
                &[r#"["artist 7"]"#, r#"["song 7"]"#][..],
            ),
            (
                "albums",
                ALBUMS_SQL,
                &[r#"["album 7"]"#, r#"["artist 7"]"#][..],
            ),
        ] {
            let scans = full_scans(&db, sql, binds).await;
            assert!(scans.is_empty(), "{name}, analyze {analyze}: {scans:?}");
        }
    }
}
