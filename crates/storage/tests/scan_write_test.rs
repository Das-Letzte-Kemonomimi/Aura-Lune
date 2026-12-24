//! Saving a scan batch by batch.

mod common;

use common::{make_dummy_track, setup_test_db};
use storage::{Database, ScanWriteCache, ScannedTrack};

fn scanned(number: usize, album: &str) -> ScannedTrack {
    ScannedTrack {
        record: make_dummy_track(
            &format!("/lib/{album}/{number}.flac"),
            &format!("Song {number}"),
            "Artist",
        ),
        album_title: album.to_string(),
        album_artist: "Artist".to_string(),
        year: None,
        cover_path: None,
        release_mbid: None,
    }
}

async fn album_of(db: &Database, track_id: i64) -> storage::AlbumRecord {
    let album_id = db
        .get_track_by_id(track_id)
        .await
        .unwrap()
        .unwrap()
        .album_id;
    let albums = db.list_albums().await.unwrap();
    albums.into_iter().find(|a| Some(a.id) == album_id).unwrap()
}

#[tokio::test]
async fn a_later_batch_adds_to_the_albums_of_an_earlier_one() {
    let db = setup_test_db().await;
    let mut cache = ScanWriteCache::default();
    let first = db
        .save_scanned_tracks(&[scanned(1, "Album")], &mut cache)
        .await
        .unwrap();
    let with_cover = ScannedTrack {
        cover_path: Some("/covers/album.jpg".to_string()),
        year: Some(2020),
        ..scanned(2, "Album")
    };
    let second = db
        .save_scanned_tracks(&[with_cover, scanned(3, "Album")], &mut cache)
        .await
        .unwrap();

    let album = album_of(&db, first[0]).await;
    assert_eq!(album.cover_path.as_deref(), Some("/covers/album.jpg"));
    assert_eq!(album.year, Some(2020));
    for id in second {
        assert_eq!(album_of(&db, id).await.id, album.id);
    }
}

#[tokio::test]
async fn a_scan_survives_an_album_deleted_between_batches() {
    let db = setup_test_db().await;
    let mut cache = ScanWriteCache::default();
    let ids = db
        .save_scanned_tracks(&[scanned(1, "Gone"), scanned(2, "Kept")], &mut cache)
        .await
        .unwrap();
    let gone = album_of(&db, ids[0]).await;
    db.delete_tracks_by_ids(&[(ids[0], Some(gone.id))])
        .await
        .unwrap();
    assert_eq!(db.list_albums().await.unwrap().len(), 1);

    let ids = db
        .save_scanned_tracks(&[scanned(3, "Kept"), scanned(4, "Gone")], &mut cache)
        .await
        .unwrap();
    assert_eq!(album_of(&db, ids[0]).await.title, "Kept");
    assert_eq!(album_of(&db, ids[1]).await.title, "Gone");
}

#[tokio::test]
async fn a_failed_batch_leaves_no_albums_behind() {
    let db = setup_test_db().await;
    let mut cache = ScanWriteCache::default();
    sqlx::query(
        "CREATE TRIGGER fail_writes BEFORE INSERT ON tracks WHEN new.title = 'Song 2'
         BEGIN SELECT RAISE(ABORT, 'forced write failure'); END;",
    )
    .execute(db.pool())
    .await
    .unwrap();
    let failed = db
        .save_scanned_tracks(&[scanned(1, "Album"), scanned(2, "Album")], &mut cache)
        .await;
    assert!(failed.is_err());
    assert!(db.list_albums().await.unwrap().is_empty());

    let ids = db
        .save_scanned_tracks(&[scanned(3, "Album")], &mut cache)
        .await
        .unwrap();
    assert_eq!(album_of(&db, ids[0]).await.title, "Album");
}

#[tokio::test]
async fn optimizing_merges_the_search_index() {
    let db = setup_test_db().await;
    let mut cache = ScanWriteCache::default();
    for number in 0..5 {
        db.save_scanned_tracks(&[scanned(number, "Album")], &mut cache)
            .await
            .unwrap();
    }
    db.optimize_search_index().await.unwrap();
    let pieces: i64 = sqlx::query_scalar("SELECT COUNT(DISTINCT segid) FROM tracks_fts_idx;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(pieces, 1);
    let found = db
        .query_library_tracks(&storage::LibraryTrackQuery {
            search: Some("song 3".to_string()),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(found.total, 1);
}
