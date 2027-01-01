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

/// NTFS allows at most 1024 names for one file.
const NAMES_PER_COPY: usize = 1000;

/// Fills `dir` with [`FILE_COUNT`] audio files: hard links to a few copies of the Opus fixture.
fn fill_library(dir: &Path) {
    let fixture =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/test_sine_440hz.opus");
    for i in 0..FILE_COUNT {
        let path = dir.join(format!("{i}.opus"));
        if i % NAMES_PER_COPY == 0 {
            std::fs::copy(&fixture, path).unwrap();
        } else {
            let copy = dir.join(format!("{}.opus", i - i % NAMES_PER_COPY));
            std::fs::hard_link(copy, path).unwrap();
        }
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
        LibraryScanner::new(&cache).scan_paths(&[&dir], &db),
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
    scanner.scan_paths(&[&dir], &db).await.unwrap();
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

/// Taking a library that cannot be read for an empty one would add its merged copies again.
#[tokio::test]
async fn a_scan_that_cannot_read_the_library_fails_and_adds_nothing() {
    let dir = temp_dir("unreadable");
    std::fs::copy(
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/test_sine_440hz.opus"),
        dir.join("song.opus"),
    )
    .unwrap();
    let db = Database::new_in_memory().await.unwrap();
    sqlx::query("ALTER TABLE track_path_aliases RENAME COLUMN track_id TO lost;")
        .execute(db.pool())
        .await
        .unwrap();

    let scanner = LibraryScanner::new(dir.join("cache"));
    let result = scanner.scan_paths(&[&dir], &db).await;
    assert!(matches!(result, Err(LibraryError::Storage(_))));
    assert_eq!(db.count_tracks().await.unwrap(), 0);
    let _ = std::fs::remove_dir_all(&dir);
}
