//! Checking and repairing the database, and forgetting analysis results.

mod common;

use common::{add, full_library, setup_test_db};
use std::collections::BTreeSet;
use storage::{AnalysisKind, Database};

async fn run(db: &Database, sql: &'static str) {
    sqlx::raw_sql(sql).execute(db.pool()).await.unwrap();
}

async fn count(db: &Database, sql: &'static str) -> i64 {
    sqlx::query_scalar(sql).fetch_one(db.pool()).await.unwrap()
}

#[tokio::test]
async fn a_healthy_library_passes_and_a_repair_leaves_it_alone() {
    let db = full_library().await;
    assert!(db.inspect().await.is_ok());

    db.repair().await.unwrap();

    assert!(db.inspect().await.is_ok());
    assert_eq!(count(&db, "SELECT COUNT(*) FROM tracks;").await, 2);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM playlist_tracks;").await, 2);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM play_events;").await, 2);
}

#[tokio::test]
async fn loose_rows_go_but_a_song_without_its_album_stays() {
    let db = full_library().await;
    run(
        &db,
        "PRAGMA foreign_keys = OFF;
         INSERT INTO playlist_tracks (playlist_id, track_id, position) SELECT id, 999, 9 FROM playlists;
         UPDATE tracks SET album_id = 777 WHERE title = 'One';
         PRAGMA foreign_keys = ON;",
    )
    .await;
    let report = db.inspect().await;
    assert_eq!(report.loose_rows, 2);
    assert!(!report.is_ok());

    db.repair().await.unwrap();

    assert!(db.inspect().await.is_ok());
    assert_eq!(count(&db, "SELECT COUNT(*) FROM tracks;").await, 2);
    assert_eq!(count(&db, "SELECT COUNT(*) FROM playlist_tracks;").await, 2);
    // The next scan reads only this song again, and so finds its album.
    let to_read = "SELECT COUNT(*) FROM tracks WHERE modified_time = 0;";
    assert_eq!(count(&db, to_read).await, 1);
}

#[tokio::test]
async fn a_search_that_misses_songs_is_built_anew() {
    let db = full_library().await;
    run(
        &db,
        "INSERT INTO tracks_fts (tracks_fts) VALUES ('delete-all');",
    )
    .await;
    assert!(!db.inspect().await.search_ok);

    db.repair().await.unwrap();

    assert!(db.inspect().await.is_ok());
    // New songs reach the search as well.
    add(&db, "/music/three.flac", "Three", "Cid").await;
    assert!(db.inspect().await.is_ok());
}

#[tokio::test]
async fn an_index_that_misses_rows_is_found_and_mended() {
    let db = full_library().await;
    // Hides the index from SQLite while a song is added.
    run(
        &db,
        "CREATE TEMP TABLE hidden AS SELECT * FROM sqlite_schema WHERE name = 'idx_tracks_added_at';
         PRAGMA writable_schema = ON;
         DELETE FROM sqlite_schema WHERE name = 'idx_tracks_added_at';
         PRAGMA writable_schema = RESET;",
    )
    .await;
    add(&db, "/music/three.flac", "Three", "Cid").await;
    run(
        &db,
        "PRAGMA writable_schema = ON;
         INSERT INTO sqlite_schema SELECT * FROM temp.hidden;
         PRAGMA writable_schema = RESET;",
    )
    .await;
    assert!(!db.inspect().await.damage.is_empty());

    db.repair().await.unwrap();

    assert_eq!(db.inspect().await.damage, Vec::<String>::new());
    assert_eq!(count(&db, "SELECT COUNT(*) FROM tracks;").await, 3);
}

#[tokio::test]
async fn only_the_chosen_analyses_are_forgotten() {
    let db = setup_test_db().await;
    let id = add(&db, "/music/one.flac", "One", "Ann").await;
    for corrected in ["''", "'[1]'"] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "INSERT INTO track_chords (track_id, file_hash, analyzer_version, beat_grid_json,
                 chords_json, user_overrides_json, created_at)
             VALUES ({id}, 'h', 'v', '', '', {corrected}, 0);"
        )))
        .execute(db.pool())
        .await
        .unwrap();
    }
    run(
        &db,
        "INSERT INTO tempo_key_attempts (track_id, file_size, modified_time) SELECT id, 0, 0 FROM tracks;",
    )
    .await;

    db.clear_analysis(&BTreeSet::from([AnalysisKind::Harmony]))
        .await
        .unwrap();
    assert_eq!(count(&db, "SELECT COUNT(*) FROM track_chords;").await, 1);
    let attempts = "SELECT COUNT(*) FROM tempo_key_attempts;";
    assert_eq!(count(&db, attempts).await, 1);

    db.clear_analysis(&BTreeSet::from([AnalysisKind::TempoKey]))
        .await
        .unwrap();
    assert_eq!(count(&db, attempts).await, 0);
}
