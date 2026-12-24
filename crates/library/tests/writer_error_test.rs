//! A failing database write must end the scan with an error, not hang it: the tag readers
//! block on a bounded channel once the writer stops draining it.

use library::{LibraryError, LibraryScanner};
use std::path::{Path, PathBuf};
use std::time::Duration;
use storage::Database;

/// More than one database batch (512) plus the channel capacity (1024), so the tag readers
/// are certain to fill the channel after the first write fails.
const FILE_COUNT: usize = 2000;

const TIMEOUT: Duration = Duration::from_secs(60);

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "auralune_writer_error_{}_{}_{}",
        name,
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Fills `dir` with [`FILE_COUNT`] audio files: hard links to one copy of the Opus fixture.
fn fill_library(dir: &Path) {
    let fixture =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/test_sine_440hz.opus");
    let first = dir.join("0.opus");
    std::fs::copy(fixture, &first).unwrap();
    for i in 1..FILE_COUNT {
        std::fs::hard_link(&first, dir.join(format!("{i}.opus"))).unwrap();
    }
}

/// Makes every following `event` on the `tracks` table fail.
async fn fail_track_writes(db: &Database, event: &str) {
    let sql = format!(
        "CREATE TRIGGER fail_writes BEFORE {event} ON tracks \
         BEGIN SELECT RAISE(ABORT, 'forced write failure'); END;"
    );
    sqlx::query(sqlx::AssertSqlSafe(sql))
        .execute(db.pool())
        .await
        .unwrap();
}

#[tokio::test]
async fn test_scan_returns_the_error_of_a_failed_batch_write() {
    let dir = temp_dir("scan");
    let cache = temp_dir("scan_cache");
    fill_library(&dir);
    let db = Database::new_in_memory().await.unwrap();
    fail_track_writes(&db, "INSERT").await;

    let result = tokio::time::timeout(
        TIMEOUT,
        LibraryScanner::new(&cache).scan_directory(&dir, &db),
    )
    .await
    .expect("the scan hung after a failed database write");

    assert!(
        matches!(result, Err(LibraryError::Storage(_))),
        "expected a storage error, got {result:?}"
    );

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn test_tag_refresh_returns_the_error_of_a_failed_batch_write() {
    let dir = temp_dir("refresh");
    let cache = temp_dir("refresh_cache");
    fill_library(&dir);
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_directory(&dir, &db).await.unwrap();
    sqlx::query("UPDATE tracks SET tag_version = 0;")
        .execute(db.pool())
        .await
        .unwrap();
    fail_track_writes(&db, "UPDATE").await;

    let result = tokio::time::timeout(TIMEOUT, scanner.refresh_outdated_tags(&db))
        .await
        .expect("the tag refresh hung after a failed database write");

    assert!(
        matches!(result, Err(LibraryError::Storage(_))),
        "expected a storage error, got {result:?}"
    );

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}
