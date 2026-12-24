//! Regrouping albums and artists over the whole library.

mod common;

use common::{make_dummy_track, setup_test_db};
use storage::{Database, TrackRecord};

fn track(path: &str, artist: &str, album_artist_tag: Option<&str>) -> TrackRecord {
    let mut track = make_dummy_track(path, path, artist);
    track.album_artist_tag = album_artist_tag.map(str::to_string);
    track.disc_no = None;
    track
}

/// Saves a track the way a scan does: under its own album title and provisional album artist.
async fn scan(db: &Database, track: &TrackRecord, album: &str) -> i64 {
    let album_artist = track.album_artist_tag.as_deref().unwrap_or(&track.artist);
    db.save_scanned_track(track, album, album_artist, None, None, None)
        .await
        .unwrap()
}

/// `(title, album artist, tracks)` of every album row, also of empty ones.
async fn albums(db: &Database) -> Vec<(String, String, i64)> {
    sqlx::query_as(
        "SELECT a.title, a.album_artist, COUNT(t.id) FROM albums a
         LEFT JOIN tracks t ON t.album_id = a.id GROUP BY a.id ORDER BY a.title, a.album_artist;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap()
}

fn album(title: &str, artist: &str, tracks: i64) -> (String, String, i64) {
    (title.into(), artist.into(), tracks)
}

async fn album_id(db: &Database, title: &str) -> i64 {
    sqlx::query_scalar("SELECT id FROM albums WHERE title = ?1;")
        .bind(title)
        .fetch_one(db.pool())
        .await
        .unwrap()
}

async fn rows_changed(db: &Database) -> i64 {
    sqlx::query_scalar("SELECT total_changes();")
        .fetch_one(db.pool())
        .await
        .unwrap()
}

/// Regroups twice and checks that the second run writes nothing.
async fn regroup(db: &Database) {
    db.reconcile_library().await.unwrap();
    let before = rows_changed(db).await;
    let again = db.reconcile_library().await.unwrap();
    assert_eq!(again.albums_regrouped, 0);
    assert_eq!(
        rows_changed(db).await,
        before,
        "a second run writes nothing"
    );
}

#[tokio::test]
async fn a_partly_tagged_folder_is_one_album() {
    let db = setup_test_db().await;
    scan(&db, &track("/m/x/1.flac", "Guest", Some("Composer")), "OST").await;
    scan(&db, &track("/m/x/2.flac", "Singer", None), "OST").await;
    scan(&db, &track("/m/x/3.flac", "Other", None), "OST").await;
    regroup(&db).await;
    assert_eq!(albums(&db).await, [album("OST", "Composer", 3)]);
}

#[tokio::test]
async fn an_untagged_song_stays_apart_when_its_folder_has_two_album_artists() {
    let db = setup_test_db().await;
    scan(&db, &track("/m/x/1.flac", "A", Some("A")), "Hits").await;
    scan(&db, &track("/m/x/2.flac", "B", Some("B")), "Hits").await;
    scan(&db, &track("/m/x/3.flac", "C", None), "Hits").await;
    regroup(&db).await;
    assert_eq!(
        albums(&db).await,
        [
            album("Hits", "A", 1),
            album("Hits", "B", 1),
            album("Hits", "C", 1)
        ]
    );
}

#[tokio::test]
async fn album_artists_are_spelled_like_the_artist() {
    let db = setup_test_db().await;
    let (common, rare) = ("TENMON & Eiichiro Yanagi", "Tenmon & Eiichirou Yanagi");
    for n in 0..3 {
        scan(
            &db,
            &track(&format!("/m/a/{n}.flac"), common, None),
            "Elegia",
        )
        .await;
    }
    scan(&db, &track("/m/b/1.flac", rare, Some(rare)), "Alato").await;
    // The same album from two folders, tagged in two spellings.
    scan(&db, &track("/m/c/1.flac", rare, Some(rare)), "Felice").await;
    scan(&db, &track("/m/d/2.flac", common, Some(common)), "felice").await;
    regroup(&db).await;
    let rows = albums(&db).await;
    assert_eq!(rows.len(), 3, "{rows:?}");
    assert!(
        rows.iter().all(|(_, artist, _)| artist == common),
        "{rows:?}"
    );
}

#[tokio::test]
async fn various_artists_spellings_are_one_album() {
    let db = setup_test_db().await;
    scan(&db, &track("/m/a/1.flac", "A", Some("VA")), "Hits").await;
    scan(
        &db,
        &track("/m/b/2.flac", "B", Some("Various Artists")),
        "Hits",
    )
    .await;
    regroup(&db).await;
    assert_eq!(albums(&db).await, [album("Hits", "Various Artists", 2)]);
}

#[tokio::test]
async fn albums_of_different_artists_keep_their_own_title_spelling() {
    let db = setup_test_db().await;
    scan(&db, &track("/m/a/1.flac", "A", None), "Single").await;
    scan(&db, &track("/m/b/1.flac", "B", None), "SINGLE").await;
    regroup(&db).await;
    assert_eq!(
        albums(&db).await,
        [album("SINGLE", "B", 1), album("Single", "A", 1)]
    );
}

#[tokio::test]
async fn discs_become_one_album_with_disc_numbers() {
    let db = setup_test_db().await;
    let mut ids = Vec::new();
    for disc in 1..=3 {
        let path = format!("/m/Alato [Disc {disc}]/1.flac");
        let title = format!("Alato [Disc {disc}]");
        ids.push(scan(&db, &track(&path, "T", Some("T")), &title).await);
    }
    // A number in the tag stays, whatever the title says.
    sqlx::query("UPDATE tracks SET disc_no = 7 WHERE id = ?1;")
        .bind(ids[2])
        .execute(db.pool())
        .await
        .unwrap();
    regroup(&db).await;
    assert_eq!(albums(&db).await, [album("Alato", "T", 3)]);
    let discs: Vec<i64> = sqlx::query_scalar("SELECT disc_no FROM tracks ORDER BY id;")
        .fetch_all(db.pool())
        .await
        .unwrap();
    assert_eq!(discs, [1, 2, 7]);

    // One file read again brings its raw title back and still joins the album.
    let kept = album_id(&db, "Alato").await;
    let path = "/m/Alato [Disc 2]/1.flac";
    scan(&db, &track(path, "T", Some("T")), "Alato [Disc 2]").await;
    regroup(&db).await;
    assert_eq!(albums(&db).await, [album("Alato", "T", 3)]);
    assert_eq!(album_id(&db, "Alato").await, kept);
}

#[tokio::test]
async fn a_lone_disc_or_another_artists_disc_stays_apart() {
    let db = setup_test_db().await;
    scan(&db, &track("/m/a/1.flac", "A", Some("A")), "Lone [Disc 1]").await;
    scan(&db, &track("/m/b/1.flac", "A", Some("A")), "Live [Disc 1]").await;
    scan(&db, &track("/m/c/1.flac", "B", Some("B")), "Live [Disc 2]").await;
    regroup(&db).await;
    assert_eq!(albums(&db).await.len(), 3);
}

#[tokio::test]
async fn an_album_keeps_its_id_and_details_when_its_spelling_changes() {
    let db = setup_test_db().await;
    let rare = "Tenmon & Eiichirou Yanagi";
    scan(&db, &track("/m/b/1.flac", rare, Some(rare)), "Alato").await;
    regroup(&db).await;
    let before = album_id(&db, "Alato").await;
    db.update_album_cover(before, "/covers/alato.jpg", None)
        .await
        .unwrap();
    // More songs make another spelling the common one.
    for n in 0..3 {
        let path = format!("/m/a/{n}.flac");
        scan(
            &db,
            &track(&path, "TENMON & Eiichiro Yanagi", None),
            "Elegia",
        )
        .await;
    }
    regroup(&db).await;
    let renamed = db.get_album_by_id(before).await.unwrap().unwrap();
    assert_eq!(renamed.album_artist, "TENMON & Eiichiro Yanagi");
    assert_eq!(renamed.cover_path.as_deref(), Some("/covers/alato.jpg"));
}

#[tokio::test]
async fn albums_can_trade_names() {
    let db = setup_test_db().await;
    let a = scan(&db, &track("/m/a/1.flac", "A", None), "One").await;
    let b = scan(&db, &track("/m/b/1.flac", "B", None), "Two").await;
    regroup(&db).await;
    // The rows hold each other's artist, as after an edit outside the app.
    sqlx::query("UPDATE albums SET title = 'Same';")
        .execute(db.pool())
        .await
        .unwrap();
    sqlx::query("UPDATE tracks SET artist = CASE id WHEN ?1 THEN 'B' ELSE 'A' END;")
        .bind(a)
        .execute(db.pool())
        .await
        .unwrap();
    regroup(&db).await;
    assert_eq!(
        albums(&db).await,
        [album("Same", "A", 1), album("Same", "B", 1)]
    );
    for (id, artist) in [(a, "B"), (b, "A")] {
        let track = db.get_track_by_id(id).await.unwrap().unwrap();
        let row = db.get_album_by_id(track.album_id.unwrap()).await.unwrap();
        assert_eq!(row.unwrap().album_artist, artist);
    }
}

#[tokio::test]
async fn a_new_solo_song_splits_older_collaborations() {
    let db = setup_test_db().await;
    let duo = scan(&db, &track("/m/a/1.flac", "Okabe, Goto", None), "Duo").await;
    regroup(&db).await;
    let names = |index: Vec<storage::ArtistIndexEntry>| {
        index.into_iter().map(|a| a.name).collect::<Vec<_>>()
    };
    assert_eq!(names(db.artist_index().await.unwrap()), ["Okabe, Goto"]);

    scan(&db, &track("/m/b/1.flac", "Okabe", None), "Solo").await;
    regroup(&db).await;
    let index = db.artist_index().await.unwrap();
    let okabe = index.iter().find(|a| a.name == "Okabe").unwrap();
    assert!(okabe.primary_track_ids.contains(&duo));
    assert_eq!(names(index), ["Goto", "Okabe"]);
}

#[tokio::test]
async fn an_artist_keeps_its_id_when_its_key_or_name_changes() {
    let db = setup_test_db().await;
    scan(&db, &track("/m/a/1.flac", "ミドリーズ", None), "A").await;
    regroup(&db).await;
    let id = db.artist_index().await.unwrap()[0].id;
    // The key an older version stored.
    sqlx::query("UPDATE artists SET match_key = 'ミトリース';")
        .execute(db.pool())
        .await
        .unwrap();
    regroup(&db).await;
    let key: String = sqlx::query_scalar("SELECT match_key FROM artists WHERE id = ?1;")
        .bind(id)
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(key, "ミドリーズ");
}

#[tokio::test]
async fn saving_a_scan_adds_no_raw_artist_names() {
    let db = setup_test_db().await;
    scan(&db, &track("/m/a/1.flac", "A feat. B", None), "X").await;
    assert!(db.list_artists().await.unwrap().is_empty());
}
