//! Artists the listener merged by hand.

mod common;

use common::{make_dummy_track, setup_test_db};
use storage::{Database, MergedArtist, StorageError};

/// Saves a track the way a scan does, on an album of its artist.
async fn scan(db: &Database, n: i64, artist: &str, album: &str) -> i64 {
    let mut track = make_dummy_track(
        &format!("/m/{album}/{n}.flac"),
        &format!("Song {n}"),
        artist,
    );
    track.album_artist_tag = Some(artist.to_string());
    track.track_no = Some(n);
    db.save_scanned_track(&track, album, artist, None, None, None)
        .await
        .unwrap()
}

/// Artists with their number of tracks, then albums as `title / album artist`.
async fn library(db: &Database) -> (Vec<(String, usize)>, Vec<String>) {
    let artists = db.artist_index().await.unwrap();
    let albums = sqlx::query_scalar(
        "SELECT title || ' / ' || album_artist FROM albums ORDER BY title, album_artist;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    let artists = artists
        .into_iter()
        .map(|artist| (artist.name, artist.primary_track_ids.len()))
        .collect();
    (artists, albums)
}

fn merged(name: &str, shown_as: &str) -> MergedArtist {
    MergedArtist {
        name: name.to_string(),
        shown_as: shown_as.to_string(),
    }
}

async fn tenmon() -> Database {
    let db = setup_test_db().await;
    scan(&db, 1, "TENMON", "Cloudy").await;
    scan(&db, 2, "TENMON", "Cloudy").await;
    scan(&db, 3, "天門", "Cloudy").await;
    db.reconcile_library().await.unwrap();
    db
}

#[tokio::test]
async fn a_merge_joins_songs_and_albums_and_undoing_it_restores_them() {
    let db = tenmon().await;
    let before = library(&db).await;
    assert_eq!(before.1, ["Cloudy / TENMON", "Cloudy / 天門"]);

    db.merge_artists("TENMON", "天門").await.unwrap();
    db.reconcile_library().await.unwrap();
    assert_eq!(
        library(&db).await,
        (vec![("天門".into(), 3)], vec!["Cloudy / 天門".into()])
    );
    assert_eq!(
        db.list_merged_artists().await.unwrap(),
        [merged("TENMON", "天門")]
    );

    db.unmerge_artist("TENMON").await.unwrap();
    db.reconcile_library().await.unwrap();
    assert_eq!(library(&db).await, before);
    assert!(db.list_merged_artists().await.unwrap().is_empty());
}

#[tokio::test]
async fn a_merge_also_covers_songs_added_later_in_another_spelling() {
    let db = tenmon().await;
    db.merge_artists("TENMON", "天門").await.unwrap();
    scan(&db, 4, "tenmon", "Later").await;
    db.reconcile_library().await.unwrap();
    assert_eq!(library(&db).await.0, [("天門".to_string(), 4)]);
}

#[tokio::test]
async fn merging_an_artist_that_others_were_merged_into_moves_them_along() {
    let db = setup_test_db().await;
    for (n, artist) in (1..).zip(["Alpha", "Beta", "Gamma"]) {
        scan(&db, n, artist, artist).await;
    }
    db.merge_artists("Alpha", "Beta").await.unwrap();
    db.merge_artists("Beta", "Gamma").await.unwrap();
    db.reconcile_library().await.unwrap();
    assert_eq!(library(&db).await.0, [("Gamma".to_string(), 3)]);
    assert_eq!(
        db.list_merged_artists().await.unwrap(),
        [merged("Alpha", "Gamma"), merged("Beta", "Gamma")]
    );

    // Undoing the second merge leaves the first one as it was.
    db.unmerge_artist("Beta").await.unwrap();
    db.reconcile_library().await.unwrap();
    assert_eq!(
        library(&db).await.0,
        [("Beta".to_string(), 2), ("Gamma".to_string(), 1)]
    );
}

#[tokio::test]
async fn merging_again_replaces_the_earlier_choice() {
    let db = tenmon().await;
    db.merge_artists("TENMON", "天門").await.unwrap();
    db.merge_artists("tenmon", "Someone").await.unwrap();
    assert_eq!(
        db.list_merged_artists().await.unwrap(),
        [merged("tenmon", "Someone")]
    );
}

#[tokio::test]
async fn impossible_merges_are_refused() {
    let db = tenmon().await;
    db.merge_artists("TENMON", "天門").await.unwrap();
    for (name, into) in [
        ("天門", "TENMON"),
        ("Aiko", " aiko "),
        ("", "Aiko"),
        ("Aiko", " "),
        ("Unknown Artist", "Aiko"),
        ("Aiko", "Various Artists"),
    ] {
        let refused = db.merge_artists(name, into).await;
        assert!(
            matches!(refused, Err(StorageError::Domain(_))),
            "{name:?} into {into:?}: {refused:?}"
        );
    }
    assert_eq!(db.list_merged_artists().await.unwrap().len(), 1);
}
