mod common;

use common::{make_dummy_track, setup_test_db};
use storage::{Database, LibraryTrackQuery};

/// Titles found for the search text, in title order.
async fn found(db: &Database, search: &str) -> Vec<String> {
    let page = db
        .query_library_tracks(&LibraryTrackQuery {
            search: Some(search.to_string()),
            sort_field: "title".to_string(),
            page_size: 100,
            ..Default::default()
        })
        .await
        .unwrap();
    page.tracks.into_iter().map(|track| track.title).collect()
}

async fn library() -> Database {
    let db = setup_test_db().await;
    let album = db
        .upsert_album("Abbey Road", "The Beatles", Some(1969), None, None)
        .await
        .unwrap();
    let mut come = make_dummy_track("/music/beatles/01 come.flac", "Come Together", "Beatles");
    come.album_id = Some(album);
    come.composer = Some("Lennon".to_string());
    db.upsert_track(&come).await.unwrap();
    for (path, title, artist) in [
        ("/music/lodz.mp3", "ŁÓDŹ nocą", "Żółć"),
        ("/music/100%.mp3", "100% \"Pure\" Love", "AC/DC"),
        ("/music/aimer.opus", "残響散歌", "Aimer"),
    ] {
        db.upsert_track(&make_dummy_track(path, title, artist))
            .await
            .unwrap();
    }
    db
}

#[tokio::test]
async fn text_is_found_anywhere_inside_a_word_and_in_any_case() {
    let db = library().await;
    for (search, expected) in [
        ("eatle", "Come Together"),
        ("ME TOG", "Come Together"),
        ("bbey ro", "Come Together"), // album title
        ("lennon", "Come Together"),
        ("łódź", "ŁÓDŹ nocą"),
        ("żółć", "ŁÓDŹ nocą"),
        ("aimer.op", "残響散歌"), // path
        ("響散歌", "残響散歌"),
        // Shorter than the index can look up.
        ("om", "Come Together"),
        ("響", "残響散歌"),
        // Characters that mean something to LIKE or FTS5.
        ("100%", "100% \"Pure\" Love"),
        ("0%", "100% \"Pure\" Love"),
        ("\"pure\"", "100% \"Pure\" Love"),
        ("ac/dc", "100% \"Pure\" Love"),
        ("artist:beatles title:come", "Come Together"),
        ("album:abbey", "Come Together"),
        ("composer:lenn", "Come Together"),
    ] {
        assert_eq!(found(&db, search).await, [expected], "{search}");
    }
    for nothing in [
        "come NOT x",
        "beatles*",
        "title:beatles",
        "(",
        "a_mer",
        "%%%",
    ] {
        assert!(found(&db, nothing).await.is_empty(), "{nothing}");
    }
    assert_eq!(found(&db, "  ").await.len(), 4);
}

#[tokio::test]
async fn the_index_follows_changes_to_tracks_and_albums() {
    let db = library().await;
    let id: i64 = sqlx::query_scalar("SELECT id FROM tracks WHERE title = 'Come Together';")
        .fetch_one(db.pool())
        .await
        .unwrap();

    // A rescan that changes the title goes through ON CONFLICT DO UPDATE.
    let mut rescanned = make_dummy_track("/music/beatles/01 come.flac", "Something", "Beatles");
    rescanned.album_id = db.get_track_by_id(id).await.unwrap().unwrap().album_id;
    db.upsert_track(&rescanned).await.unwrap();
    assert!(found(&db, "together").await.is_empty());
    assert_eq!(found(&db, "something").await, ["Something"]);
    assert_eq!(found(&db, "abbey").await, ["Something"]);

    sqlx::query("UPDATE albums SET title = 'Let It Be' WHERE title = 'Abbey Road';")
        .execute(db.pool())
        .await
        .unwrap();
    assert!(found(&db, "abbey").await.is_empty());
    assert_eq!(found(&db, "let it").await, ["Something"]);

    // A rename and a move to another album.
    db.update_track_path(id, "/music/renamed/bonus.flac")
        .await
        .unwrap();
    assert!(found(&db, "01 come").await.is_empty());
    assert_eq!(found(&db, "renamed/bonus").await, ["Something"]);
    let other = db
        .upsert_album("Revolver", "The Beatles", Some(1966), None, None)
        .await
        .unwrap();
    db.link_track_to_album(id, other).await.unwrap();
    assert!(found(&db, "let it").await.is_empty());
    assert_eq!(found(&db, "revolver").await, ["Something"]);

    db.delete_tracks_by_ids(&[(id, None)]).await.unwrap();
    assert!(found(&db, "something").await.is_empty());
    assert!(found(&db, "revolver").await.is_empty());
}

#[tokio::test]
async fn hiding_duplicates_keeps_one_copy_of_what_matches() {
    let db = setup_test_db().await;
    let mut ids = Vec::new();
    for (path, title, format, duration_ms) in [
        ("/a/song.mp3", "Song", "MP3", 180_200),
        ("/b/song.flac", " song ", "FLAC", 179_900),
        ("/c/song.flac", "SONG", "FLAC", 180_000),
        ("/d/live.flac", "Song", "FLAC", 240_000),
    ] {
        let mut track = make_dummy_track(path, title, "Artist");
        track.format = format.to_string();
        track.duration_ms = duration_ms;
        ids.push(db.upsert_track(&track).await.unwrap());
    }
    let shown = |format: Option<&str>| {
        let query = LibraryTrackQuery {
            hide_duplicates: true,
            facet_format: format.map(str::to_string),
            sort_field: "added".to_string(),
            page_size: 10,
            ..Default::default()
        };
        let db = db.clone();
        async move {
            let page = db.query_library_tracks(&query).await.unwrap();
            let mut ids: Vec<i64> = page.tracks.iter().map(|track| track.id).collect();
            ids.sort_unstable();
            assert_eq!(page.total, ids.len() as u64);
            ids
        }
    };
    assert_eq!(shown(None).await, [ids[0], ids[3]]);
    // The first copy is an MP3, so the first FLAC stands for the song here.
    assert_eq!(shown(Some("flac")).await, [ids[1], ids[3]]);
}

#[tokio::test]
async fn one_or_two_letters_are_found_in_any_case_outside_latin() {
    let db = setup_test_db().await;
    for (path, title) in [("/music/a.mp3", "Ян"), ("/music/b.mp3", "ŻÓŁW")] {
        db.upsert_track(&make_dummy_track(path, title, "Artist"))
            .await
            .unwrap();
    }
    for (search, expected) in [
        ("Ян", "Ян"),
        ("ян", "Ян"),
        ("Я", "Ян"),
        ("żó", "ŻÓŁW"),
        ("title:ó", "ŻÓŁW"),
    ] {
        assert_eq!(found(&db, search).await, [expected], "{search}");
    }
}
