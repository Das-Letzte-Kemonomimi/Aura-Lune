mod common;

use common::{make_dummy_track, setup_test_db};
use std::io::{Seek, SeekFrom, Write};
use storage::Database;

#[tokio::test]
async fn an_intact_database_has_no_problems() {
    let db = setup_test_db().await;
    db.upsert_track(&make_dummy_track("/m/a.flac", "A", "X"))
        .await
        .unwrap();

    assert!(db.quick_check().await.unwrap().is_empty());
}

#[tokio::test]
async fn a_damaged_file_is_reported() {
    let dir = std::env::temp_dir().join(format!("auralune_quick_check_{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("library.db");
    let db = Database::open(&path).await.unwrap();
    db.upsert_track(&make_dummy_track("/m/a.flac", "A", "X"))
        .await
        .unwrap();
    let root: i64 = sqlx::query_scalar("SELECT rootpage FROM sqlite_master WHERE name = 'tracks';")
        .fetch_one(db.pool())
        .await
        .unwrap();
    let page: i64 = sqlx::query_scalar("PRAGMA page_size;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    sqlx::query("PRAGMA wal_checkpoint(TRUNCATE);")
        .execute(db.pool())
        .await
        .unwrap();
    db.pool().close().await;

    // Garbage over the root page of the tracks table.
    let mut file = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
    file.seek(SeekFrom::Start(((root - 1) * page) as u64))
        .unwrap();
    file.write_all(&vec![0xAB; page as usize]).unwrap();
    drop(file);

    // SQLite may also refuse to read the file at all, which the caller reports as well.
    let problems = match Database::open(&path).await {
        Ok(db) => db.quick_check().await,
        Err(e) => Err(e),
    };
    assert!(problems.map_or(true, |found| !found.is_empty()));
    let _ = std::fs::remove_dir_all(&dir);
}
