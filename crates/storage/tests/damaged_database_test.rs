//! Opening a database file that is damaged in part or as a whole.

mod common;

use common::{add, fill_library};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection};
use std::collections::BTreeMap;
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
        // Groups the songs, as a scan does, so that a later repair finds nothing to add.
        db.reconcile_library().await.unwrap();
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

/// Whether everything in `name` can be made anew from the other tables.
fn is_derived(kind: &str, name: &str) -> bool {
    kind == "index" || name.starts_with("sqlite_stat") || name.starts_with("tracks_fts")
}

/// The first page of every table and index, by type and name.
async fn schema(db: &Database) -> Vec<(String, String, i64)> {
    sqlx::query_as("SELECT type, name, rootpage FROM sqlite_schema WHERE rootpage > 0;")
        .fetch_all(db.pool())
        .await
        .unwrap()
}

/// How many rows each table holds that cannot be made anew.
async fn row_counts(db: &Database) -> BTreeMap<String, i64> {
    let mut counts = BTreeMap::new();
    for (kind, name, _) in schema(db).await {
        if !is_derived(&kind, &name) {
            let count =
                sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM \"{name}\" NOT INDEXED;"));
            let count = sqlx::query_scalar(count).fetch_one(db.pool()).await;
            counts.insert(name, count.unwrap());
        }
    }
    counts
}

/// Repairs the database at `path`, which must not lose a row, and returns what went wrong.
async fn repair_problem(path: &Path, rows: &BTreeMap<String, i64>) -> Option<String> {
    let db = Database::open(path).await.unwrap();
    // A connection that knows the schema from before the repair, as others in the app do.
    let mut other = db.pool().acquire().await.unwrap();
    let by_index =
        "SELECT COUNT(*) FROM tracks INDEXED BY sqlite_autoindex_tracks_1 WHERE path > '';";
    let _ = sqlx::query_scalar::<_, i64>(by_index)
        .fetch_one(&mut *other)
        .await;
    let repaired = db.repair().await;
    let report = db.inspect().await;
    let found: Option<i64> = sqlx::query_scalar(by_index)
        .fetch_one(&mut *other)
        .await
        .ok();
    drop(other);
    let problem = match repaired {
        Err(e) => Some(e.to_string()),
        Ok(()) if !report.is_ok() => Some(format!("{report:?}")),
        Ok(()) if row_counts(&db).await != *rows => Some("rows are missing".to_string()),
        Ok(()) if found != rows.get("tracks").copied() => {
            Some(format!("another connection finds {found:?} songs"))
        }
        Ok(()) => None,
    };
    db.close().await;
    problem
}

#[tokio::test]
async fn a_repair_mends_what_the_tables_can_give_back() {
    let dir = TempDir::new();
    let library = dir.library().await;
    let (size, _) = pages(&library).await;
    let db = Database::open(&library).await.unwrap();
    let (rows, schema) = (row_counts(&db).await, schema(&db).await);
    db.close().await;

    let mut problems = Vec::new();
    for (kind, name, root) in schema {
        if is_derived(&kind, &name) {
            let path = dir.damaged(&library, (root as u64 - 1) * size, size as usize);
            if let Some(problem) = repair_problem(&path, &rows).await {
                problems.push(format!("{name}: {problem}"));
            }
        }
    }
    assert!(problems.is_empty(), "{problems:#?}");
}

#[tokio::test]
async fn a_repair_mends_an_index_that_is_damaged_deep_inside() {
    let dir = TempDir::new();
    let library = dir.library().await;
    let db = Database::open(&library).await.unwrap();
    for n in 0..400 {
        let (path, title) = (format!("/music/more/{n:04}.flac"), format!("Song {n}"));
        add(&db, &path, &title, "Cid").await;
    }
    db.reconcile_library().await.unwrap();
    let rows = row_counts(&db).await;
    db.close().await;
    let (size, roots) = pages(&library).await;
    let root = roots
        .iter()
        .find(|(name, _)| name == "sqlite_autoindex_tracks_1")
        .unwrap()
        .1;
    let start = ((root - 1) * size) as usize;
    let page = &std::fs::read(&library).unwrap()[start..start + size as usize];
    assert_eq!(page[0], 2, "the index should have more than one level");
    // The last page below the first one.
    let child = u32::from_be_bytes(page[8..12].try_into().unwrap());

    let path = dir.damaged(&library, (u64::from(child) - 1) * size, size as usize);
    assert_eq!(repair_problem(&path, &rows).await, None);
}

#[tokio::test]
async fn a_repair_that_cannot_mend_a_table_changes_nothing() {
    let dir = TempDir::new();
    let library = dir.library().await;
    let (size, _) = pages(&library).await;
    let db = Database::open(&library).await.unwrap();
    let all = schema(&db).await;
    db.close().await;

    for (kind, name, root) in &all {
        if is_derived(kind, name) {
            continue;
        }
        let path = dir.damaged(&library, (*root as u64 - 1) * size, size as usize);
        let db = Database::open(&path).await.unwrap();
        assert!(db.repair().await.is_err(), "{name}");
        assert_eq!(schema(&db).await, all, "{name}");
        assert!(!db.inspect().await.damage.is_empty(), "{name}");
        db.close().await;
    }
}

#[tokio::test]
async fn only_a_damaged_file_is_called_damaged() {
    let dir = TempDir::new();
    let library = dir.library().await;
    assert!(!Database::is_file_damaged(&library).await);

    let (size, roots) = pages(&library).await;
    for name in ["playlists", "idx_tracks_artist", "tracks_fts_config"] {
        let root = roots.iter().find(|(n, _)| n == name).unwrap().1;
        let path = dir.damaged(&library, (root - 1) * size, size as usize);
        assert!(Database::is_file_damaged(&path).await, "{name}");
    }
    let text = dir.0.join("text.db");
    std::fs::write(
        &text,
        "This is not a database, but it is a file.".repeat(50),
    )
    .unwrap();
    assert!(Database::is_file_damaged(&text).await);

    // These cannot be used here either, but nothing says that they are damaged.
    let newer = dir.0.join("newer.db");
    std::fs::copy(&library, &newer).unwrap();
    let mut conn = SqliteConnectOptions::new()
        .filename(&newer)
        .connect()
        .await
        .unwrap();
    sqlx::query("PRAGMA user_version = 9999;")
        .execute(&mut conn)
        .await
        .unwrap();
    conn.close().await.unwrap();
    assert!(Database::check_file(&newer).await.is_err());
    assert!(!Database::is_file_damaged(&newer).await);
    assert!(!Database::is_file_damaged(&dir.0.join("missing.db")).await);
}
