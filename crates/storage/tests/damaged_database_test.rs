//! Opening a database file that is damaged in part or as a whole.

mod common;

use common::fill_library;
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection};
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use storage::Database;

/// A folder of its own per test, removed afterwards.
struct TempDir(PathBuf);

impl TempDir {
    fn new() -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("auralune-damaged-{}-{seq}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    /// The file of a closed library with something in every part.
    async fn library(&self) -> PathBuf {
        let path = self.0.join("library.db");
        let db = Database::open(&path).await.unwrap();
        fill_library(&db).await;
        db.close().await;
        path
    }

    /// A copy of `library` with garbage over `len` bytes from `start`.
    fn damaged(&self, library: &Path, start: u64, len: usize) -> PathBuf {
        let path = self.0.join("damaged.db");
        for suffix in ["-wal", "-shm"] {
            let _ = std::fs::remove_file(self.0.join(format!("damaged.db{suffix}")));
        }
        std::fs::copy(library, &path).unwrap();
        let mut file = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
        file.seek(SeekFrom::Start(start)).unwrap();
        file.write_all(&vec![0xAB; len]).unwrap();
        path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The page size, and the first page of every table and index.
async fn pages(library: &Path) -> (u64, Vec<(String, u64)>) {
    let mut conn = SqliteConnectOptions::new()
        .filename(library)
        .read_only(true)
        .connect()
        .await
        .unwrap();
    let size: i64 = sqlx::query_scalar("PRAGMA page_size;")
        .fetch_one(&mut conn)
        .await
        .unwrap();
    let roots: Vec<(String, i64)> =
        sqlx::query_as("SELECT name, rootpage FROM sqlite_schema WHERE rootpage > 0;")
            .fetch_all(&mut conn)
            .await
            .unwrap();
    conn.close().await.unwrap();
    let roots = roots.into_iter().map(|(name, root)| (name, root as u64));
    (size as u64, roots.collect())
}

#[tokio::test]
async fn damage_in_one_table_or_index_does_not_stop_the_start() {
    let dir = TempDir::new();
    let library = dir.library().await;
    let (size, roots) = pages(&library).await;

    let mut refused = Vec::new();
    let mut unnoticed = Vec::new();
    for (name, root) in roots {
        let path = dir.damaged(&library, (root - 1) * size, size as usize);
        match Database::open(&path).await {
            Ok(db) => {
                if db.inspect().await.is_ok() {
                    unnoticed.push(name);
                }
                db.close().await;
            }
            Err(e) => refused.push(format!("{name}: {e}")),
        }
    }
    assert!(refused.is_empty(), "{refused:#?}");
    // The check in the settings still finds what the start passed over.
    assert_eq!(unnoticed, [""; 0]);
}

#[tokio::test]
async fn a_file_that_cannot_be_read_at_all_is_reported_and_left_alone() {
    let dir = TempDir::new();
    let library = dir.library().await;
    let size = pages(&library).await.0 as usize;
    let whole = std::fs::metadata(&library).unwrap().len() as usize;

    // The whole file, its first page, and only the list of tables behind the file header.
    for (start, len) in [(0, whole), (0, size), (100, size - 100)] {
        let path = dir.damaged(&library, start, len);
        let before = std::fs::read(&path).unwrap();
        assert!(Database::open(&path).await.is_err(), "{start}+{len}");
        assert!(std::fs::read(&path).unwrap() == before, "{start}+{len}");
    }
}
