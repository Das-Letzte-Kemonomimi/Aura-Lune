//! The song credits cache and the library tags credits are matched against.

use domain::credits::{SongCredits, SongPerson, SongRole};
use storage::{Database, TrackRecord};

mod common;
use common::make_dummy_track;

async fn add_track(db: &Database, path: &str, title: &str, composer: Option<&str>) -> i64 {
    db.upsert_track(&TrackRecord {
        composer: composer.map(str::to_string),
        // A tag version above 0 makes the upsert keep the composer.
        tag_version: Some(storage::CURRENT_TAG_VERSION),
        ..make_dummy_track(path, title, "Nova")
    })
    .await
    .unwrap()
}

fn credits() -> SongCredits {
    SongCredits {
        recording_id: Some("abc".to_string()),
        people: vec![SongPerson {
            name: "Writer".to_string(),
            role: SongRole::Writer,
            details: Vec::new(),
        }],
        ..Default::default()
    }
}

#[tokio::test]
async fn cached_credits_come_back_until_the_tags_change() {
    let db = Database::new_in_memory().await.unwrap();
    let id = add_track(&db, "/m/a.flac", "Tide", None).await;
    assert_eq!(db.track_credits(id, "Tide", "Nova").await.unwrap(), None);

    db.save_track_credits(id, "Tide", "Nova", &credits(), 100)
        .await
        .unwrap();
    assert_eq!(
        db.track_credits(id, "Tide", "Nova").await.unwrap(),
        Some((credits(), 100))
    );
    assert_eq!(db.track_credits(id, "Tide II", "Nova").await.unwrap(), None);

    // A new lookup replaces the old one.
    db.save_track_credits(id, "Tide II", "Nova", &SongCredits::default(), 200)
        .await
        .unwrap();
    assert_eq!(
        db.track_credits(id, "Tide II", "Nova").await.unwrap(),
        Some((SongCredits::default(), 200))
    );
}

#[tokio::test]
async fn deleting_a_track_drops_its_credits() {
    let db = Database::new_in_memory().await.unwrap();
    let id = add_track(&db, "/m/a.flac", "Tide", None).await;
    db.save_track_credits(id, "Tide", "Nova", &credits(), 100)
        .await
        .unwrap();
    db.delete_track(id).await.unwrap();
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM track_credits;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn library_songs_carry_the_composer() {
    let db = Database::new_in_memory().await.unwrap();
    add_track(&db, "/m/a.flac", "Tide", Some("Writer")).await;
    let songs = db.library_songs().await.unwrap();
    assert_eq!(songs.len(), 1);
    assert_eq!(songs[0].title, "Tide");
    assert_eq!(songs[0].composer.as_deref(), Some("Writer"));
}
