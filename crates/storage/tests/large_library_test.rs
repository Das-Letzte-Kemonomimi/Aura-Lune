//! A library of 12 000 tracks: pages far down the list hold the right tracks, whatever the order.

mod common;

use common::setup_test_db;
use storage::{Database, LibraryTrackQuery};

const TRACKS: usize = 12_000;

async fn large_library() -> Database {
    let db = setup_test_db().await;
    sqlx::query(
        "INSERT INTO albums (id, title, album_artist, year)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 6000)
         SELECT i, 'Album ' || (i * 7919 % 6000), 'Artist ' || (i % 1500), 1960 + i % 60 FROM n;",
    )
    .execute(db.pool())
    .await
    .unwrap();
    // Values repeat a lot, so the ties decide much of every order.
    sqlx::query(
        "INSERT INTO tracks (path, title, artist, album_id, track_no, duration_ms, format, sample_rate,
                             channels, bit_depth, file_size, modified_time, play_count, last_played_at,
                             rating, added_at, bpm, genre, total_play_time_ms)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1)
         SELECT '/music/' || i || '.flac', 'Song ' || (i * 7919 % 20011),
                CASE i % 5 WHEN 0 THEN 'ARTIST ' ELSE 'Artist ' END || (i % 1500),
                CASE WHEN i % 50 > 0 THEN 1 + i % 6000 END, i % 12, 1000 * (i % 400),
                CASE i % 3 WHEN 0 THEN 'FLAC' ELSE 'MP3' END, 44100, 2,
                CASE i % 9 WHEN 0 THEN 24 WHEN 3 THEN 16 END, i % 9000, i % 7000,
                i % 50, CASE WHEN i % 4 = 0 THEN i % 3000 END, i % 6, i % 500,
                CASE WHEN i % 3 > 0 THEN 60 + i % 120 END,
                CASE i % 4 WHEN 0 THEN 'Rock; Jazz' WHEN 1 THEN 'Pop' WHEN 2 THEN 'Ambient' END, i % 800
         FROM n;",
    )
    .bind(TRACKS as i64)
    .execute(db.pool())
    .await
    .unwrap();
    sqlx::query("ANALYZE;").execute(db.pool()).await.unwrap();
    db
}

#[tokio::test]
async fn deep_pages_continue_the_list_without_gaps() {
    let db = large_library().await;
    let sorted = |field: &str, order: &str| LibraryTrackQuery {
        sort_field: field.to_string(),
        sort_order: order.to_string(),
        ..LibraryTrackQuery::default()
    };
    let queries = [
        sorted("default", "asc"),
        sorted("default", "desc"),
        sorted("title", "asc"),
        sorted("album", "asc"),
        sorted("year", "desc"),
        sorted("genre", "asc"),
        sorted("bpm", "asc"),
        sorted("bpm", "desc"),
        sorted("date", "desc"),
        sorted("file_size", "asc"),
        sorted("play_time", "desc"),
        LibraryTrackQuery {
            smart_filter: Some("high_bpm".to_string()),
            ..LibraryTrackQuery::default()
        },
        LibraryTrackQuery {
            smart_filter: Some("hires".to_string()),
            ..sorted("album", "desc")
        },
        LibraryTrackQuery {
            group_by: Some("album".to_string()),
            ..LibraryTrackQuery::default()
        },
        LibraryTrackQuery {
            search: Some("song 12".to_string()),
            hide_duplicates: true,
            ..LibraryTrackQuery::default()
        },
    ];
    for query in queries {
        let all = db.query_library_track_ids(&query).await.unwrap();
        let last = all.len().div_ceil(100) as u32;
        for number in [5, 6, last / 2, last] {
            let page = db
                .query_library_tracks(&LibraryTrackQuery {
                    page: number,
                    page_size: 100,
                    ..query.clone()
                })
                .await
                .unwrap();
            assert_eq!(page.total, all.len() as u64, "{query:?}");
            assert_eq!(page.library_total, TRACKS as u64);
            let ids: Vec<i64> = page.tracks.iter().map(|track| track.id).collect();
            let from = (page.page as usize - 1) * 100;
            assert_eq!(
                ids,
                all[from..(from + 100).min(all.len())],
                "page {number} of {query:?}"
            );
        }
    }
}

/// Songs that only the id tells apart, such as untagged recordings with one title.
#[tokio::test]
async fn songs_equal_in_every_sort_column_are_paged_by_id() {
    const TWINS: i64 = 1_200;
    let db = setup_test_db().await;
    sqlx::query(
        "INSERT INTO tracks (path, title, artist, duration_ms, format, sample_rate, channels,
                             file_size, modified_time, play_count, last_played_at, rating, added_at,
                             bpm, genre, total_play_time_ms)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1)
         SELECT '/music/' || i || '.flac', 'Untitled', 'Unknown', 1000, 'FLAC', 44100, 2,
                5000, 100, 3, 200, 4, 300, 120, 'Rock', 3000
         FROM n;",
    )
    .bind(TWINS)
    .execute(db.pool())
    .await
    .unwrap();
    sqlx::query("ANALYZE;").execute(db.pool()).await.unwrap();

    // Without the id, SQLite returns them in the order of the index it reads, in some sorts
    // backwards, and the pages can disagree with the whole list.
    let by_id: Vec<i64> = (1..=TWINS).collect();
    for field in [
        "title",
        "artist",
        "album",
        "album_artist",
        "genre",
        "composer",
        "year",
        "track_no",
        "duration",
        "format",
        "quality",
        "bitrate",
        "bpm",
        "key",
        "plays",
        "play_time",
        "last_played",
        "rating",
        "added",
        "date",
        "file_size",
    ] {
        for order in ["asc", "desc"] {
            let query = LibraryTrackQuery {
                sort_field: field.to_string(),
                sort_order: order.to_string(),
                page_size: 100,
                ..LibraryTrackQuery::default()
            };
            let all = db.query_library_track_ids(&query).await.unwrap();
            assert_eq!(all, by_id, "whole list by {field} {order}");
            let mut paged = Vec::new();
            for page in 1..=(TWINS / 100) as u32 {
                let query = LibraryTrackQuery {
                    page,
                    ..query.clone()
                };
                let page = db.query_library_tracks(&query).await.unwrap();
                paged.extend(page.tracks.iter().map(|track| track.id));
            }
            assert_eq!(paged, by_id, "pages by {field} {order}");
        }
    }
}
