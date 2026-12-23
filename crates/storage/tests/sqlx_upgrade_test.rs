//! A database written by the build that used sqlx 0.8 (with its older bundled SQLite) must open,
//! migrate and answer the same after an upgrade of sqlx or SQLite.
//!
//! `fixtures/written_by_sqlx_0_8.db` holds made-up tracks only. Do not regenerate it with a newer
//! sqlx: then it would no longer prove anything.

mod common;

use common::make_dummy_track;
use sqlx::Row;
use std::path::{Path, PathBuf};
use storage::{Database, LibraryTrackQuery};

const PLAYLIST_ORDER: [&str; 3] = ["Zażółć gęślą jaźń", "夜に駆ける", "Blue Monday"];

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/written_by_sqlx_0_8.db")
}

/// A database file of its own for one test, deleted with its WAL files at the end.
struct TempDb(PathBuf);

impl TempDb {
    fn new(name: &str) -> Self {
        Self(std::env::temp_dir().join(format!("auralune_{name}_{}.db", std::process::id())))
    }
}

impl Drop for TempDb {
    fn drop(&mut self) {
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", self.0.display()));
        }
    }
}

async fn found(db: &Database, search: &str) -> Vec<String> {
    let page = db
        .query_library_tracks(&LibraryTrackQuery {
            search: Some(search.to_string()),
            page_size: 100,
            ..Default::default()
        })
        .await
        .unwrap();
    page.tracks.into_iter().map(|track| track.title).collect()
}

async fn assert_intact(db: &Database) {
    let check: String = sqlx::query("PRAGMA integrity_check;")
        .fetch_one(db.pool())
        .await
        .unwrap()
        .get(0);
    assert_eq!(check, "ok");
}

#[tokio::test]
async fn a_database_from_sqlx_0_8_keeps_its_content_and_search_index() {
    let file = TempDb::new("sqlx_upgrade");
    std::fs::copy(fixture(), &file.0).unwrap();

    let db = Database::open(&file.0).await.unwrap();

    assert_intact(&db).await;
    assert_eq!(db.count_tracks().await.unwrap(), 4);
    // Inside a word: only the trigram index of the old SQLite finds it.
    assert_eq!(found(&db, "onda").await, ["Blue Monday"]);
    assert_eq!(found(&db, "gęślą").await, ["Zażółć gęślą jaźń"]);

    let playlist = db.list_playlists().await.unwrap().remove(0);
    assert_eq!(playlist.name, "Mix");
    let titles: Vec<String> = db
        .get_playlist_tracks(playlist.id)
        .await
        .unwrap()
        .into_iter()
        .map(|track| track.title)
        .collect();
    assert_eq!(titles, PLAYLIST_ORDER);
    let volume = db.get_app_setting("volume").await.unwrap();
    assert_eq!(volume.as_deref(), Some("0.42"));

    // The index triggers written by the old SQLite still run.
    db.upsert_track(&make_dummy_track("/m/new.flac", "Starlight", "Muse"))
        .await
        .unwrap();
    assert_eq!(found(&db, "arlig").await, ["Starlight"]);
    db.pool().close().await;
}

/// Writes the fixture. Kept to show what is in it.
#[tokio::test]
#[ignore = "run once, before sqlx 0.9"]
async fn write_fixture() {
    let source = TempDb::new("sqlx_fixture_source");
    let db = Database::open(&source.0).await.unwrap();
    let mut ids = Vec::new();
    for (n, title) in PLAYLIST_ORDER.iter().chain(&["Untouched"]).enumerate() {
        let track = make_dummy_track(&format!("/m/{n}.flac"), title, "Artist");
        ids.push(db.upsert_track(&track).await.unwrap());
    }
    let playlist = db.create_playlist("Mix").await.unwrap();
    db.add_tracks_to_playlist(playlist, &ids[..3])
        .await
        .unwrap();
    db.set_app_setting("volume", "0.42").await.unwrap();
    std::fs::create_dir_all(fixture().parent().unwrap()).unwrap();
    db.library_backup_into(&fixture()).await.unwrap();
    db.pool().close().await;
}
