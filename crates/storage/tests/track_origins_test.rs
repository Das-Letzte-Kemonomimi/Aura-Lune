//! Migration v30 and the lookup of online items in the library.

mod common;

use common::{add, make_dummy_track, setup_test_db};
use storage::{Database, LibraryMatch, MatchBasis, OnlineItem, OnlineKind};

fn online(external_id: &str, title: &str, subtitle: &str, duration_ms: Option<u64>) -> OnlineItem {
    OnlineItem {
        provider_id: "youtube".to_string(),
        scope: String::new(),
        external_id: external_id.to_string(),
        kind: OnlineKind::Track,
        title: title.to_string(),
        subtitle: Some(subtitle.to_string()),
        album: None,
        duration_ms,
    }
}

/// An item that only its id can find.
fn by_id(external_id: &str) -> OnlineItem {
    online(external_id, "Something else", "Nobody", None)
}

fn album(title: &str, subtitle: &str) -> OnlineItem {
    OnlineItem {
        kind: OnlineKind::Album,
        ..online("MPREb_x", title, subtitle, None)
    }
}

async fn match_one(db: &Database, item: OnlineItem) -> Option<LibraryMatch> {
    db.match_online_items(vec![item]).await.unwrap().remove(0)
}

async fn matched_id(db: &Database, item: OnlineItem) -> Option<i64> {
    match_one(db, item).await.and_then(|m| m.track_id)
}

/// A song of an album, as a scan stores it.
async fn add_to_album(
    db: &Database,
    path: &str,
    (title, artist): (&str, &str),
    (album, album_artist): (&str, &str),
    duration_ms: i64,
) -> i64 {
    let album_id = db
        .upsert_album(album, album_artist, None, None, None)
        .await
        .unwrap();
    let mut track = make_dummy_track(path, title, artist);
    track.album_id = Some(album_id);
    track.duration_ms = duration_ms;
    db.upsert_track(&track).await.unwrap()
}

#[tokio::test]
async fn upgrading_records_only_addresses_that_name_one_song() {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!("auralune_origins_{}_{nanos}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("library.db");

    // What version 29 left behind, in the forms downloads have stored addresses in.
    let downloads = [
        // A download started in Search before version 30, and one with yt-dlp's own address.
        ("search", "https://music.youtube.com/watch?v=aaaaaaaaaaa"),
        ("pasted", "https://www.youtube.com/watch?v=bbbbbbbbbbb"),
        ("short", "https://youtu.be/ccccccccccc"),
        // Stored for every song of a list.
        (
            "list1",
            "https://www.youtube.com/watch?v=ddddddddddd&list=PL1",
        ),
        (
            "list2",
            "https://www.youtube.com/watch?v=ddddddddddd&list=PL1",
        ),
        (
            "list3",
            "https://www.youtube.com/watch?v=ddddddddddd&list=PL1",
        ),
        (
            "one-of-list",
            "https://www.youtube.com/watch?v=eeeeeeeeeee&list=PL2",
        ),
        (
            "playlist",
            "https://music.youtube.com/playlist?list=OLAK5uy_x",
        ),
        ("album", "https://music.youtube.com/browse/MPREb_x"),
        ("shared1", "https://music.youtube.com/watch?v=fffffffffff"),
        ("shared2", "https://music.youtube.com/watch?v=fffffffffff"),
        ("elsewhere", "https://soundcloud.com/a/b"),
    ];
    let mut ids = std::collections::HashMap::new();
    {
        let db = Database::open(&path).await.unwrap();
        for (name, address) in downloads {
            let file = format!("/music/{name}.opus");
            let id = add(&db, &file, name, "Artist").await;
            db.mark_tracks_source(&[file], "ytdlp", Some(address))
                .await
                .unwrap();
            ids.insert(name, id);
        }
        add(&db, "/music/own.flac", "Own", "Artist").await;
        sqlx::raw_sql("DROP TABLE track_origins; PRAGMA user_version = 29;")
            .execute(db.pool())
            .await
            .unwrap();
        db.pool().close().await;
    }

    assert!(Database::is_outdated(&path).await.unwrap());
    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, storage::schema::SCHEMA_VERSION);
    let origins: Vec<(String, String, String, i64)> = sqlx::query_as(
        "SELECT provider_id, scope, external_id, track_id FROM track_origins ORDER BY external_id;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    let expected = [
        ("aaaaaaaaaaa", "search"),
        ("bbbbbbbbbbb", "pasted"),
        ("ccccccccccc", "short"),
    ]
    .map(|(video, name)| {
        (
            "youtube".to_string(),
            String::new(),
            video.to_string(),
            ids[name],
        )
    });
    assert_eq!(origins, expected);
    assert_eq!(db.list_tracks().await.unwrap().len(), downloads.len() + 1);
    assert_eq!(
        matched_id(&db, by_id("aaaaaaaaaaa")).await,
        Some(ids["search"])
    );
    assert_eq!(matched_id(&db, by_id("ddddddddddd")).await, None);

    db.pool().close().await;
    std::fs::remove_dir_all(&dir).unwrap();
}

#[tokio::test]
async fn an_origin_follows_the_song_through_a_merge_and_goes_with_it() {
    let db = setup_test_db().await;
    let keeper = add(&db, "/new/song.opus", "Song", "Artist").await;
    let moved = add(&db, "/old/song.opus", "Song", "Artist").await;
    db.add_track_origins(moved, "youtube", "", &["asked", "reported", ""])
        .await
        .unwrap();
    // Both copies may know the item already.
    db.add_track_origins(keeper, "youtube", "", &["reported"])
        .await
        .unwrap();

    // A moved file is relinked by merging its old row into the new one.
    db.merge_tracks(keeper, &[moved], &[]).await.unwrap();

    for id in ["asked", "reported"] {
        let found = match_one(&db, by_id(id)).await.unwrap();
        assert_eq!(
            (found.basis, found.track_id),
            (MatchBasis::Exact, Some(keeper))
        );
    }
    db.delete_track(keeper).await.unwrap();
    assert_eq!(match_one(&db, by_id("asked")).await, None);
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM track_origins;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn one_id_on_two_servers_names_two_songs() {
    let db = setup_test_db().await;
    let first = add(&db, "/a.flac", "First", "Artist").await;
    let second = add(&db, "/b.flac", "Second", "Artist").await;
    for (track, scope) in [(first, "one"), (second, "two")] {
        db.add_track_origins(track, "navidrome", scope, &["42"])
            .await
            .unwrap();
    }
    let on = |provider_id: &str, scope: &str| OnlineItem {
        provider_id: provider_id.to_string(),
        scope: scope.to_string(),
        ..by_id("42")
    };
    let found = db
        .match_online_items(vec![
            on("navidrome", "two"),
            on("navidrome", "one"),
            on("navidrome", "three"),
            on("jellyfin", "one"),
            by_id("42"),
        ])
        .await
        .unwrap();
    let ids: Vec<Option<i64>> = found
        .iter()
        .map(|m| m.as_ref().and_then(|m| m.track_id))
        .collect();
    assert_eq!(ids, [Some(second), Some(first), None, None, None]);
}

#[tokio::test]
async fn a_fresh_download_is_found_before_its_artists_are_sorted_out() {
    let db = setup_test_db().await;
    let id = add_to_album(
        &db,
        "/music/Queen/Bohemian Rhapsody.opus",
        ("Bohemian Rhapsody", "Queen"),
        ("A Night at the Opera", "Queen"),
        354_600,
    )
    .await;
    let credits: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM track_artists;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(credits, 0);

    let found = match_one(
        &db,
        online(
            "other",
            "Bohemian Rhapsody (Remastered 2011)",
            "Queen",
            Some(355_000),
        ),
    )
    .await
    .unwrap();
    assert_eq!(found.basis, MatchBasis::SameSong);
    assert_eq!(found.track_id, Some(id));
    assert!(found.album_id.is_some());
    assert_eq!(found.title, "Bohemian Rhapsody");
    assert_eq!(found.artist, "Queen");
    assert_eq!(found.album.as_deref(), Some("A Night at the Opera"));
    assert_eq!(found.format.as_deref(), Some("FLAC"));
}

#[tokio::test]
async fn sorted_out_artists_find_a_title_spelled_another_way() {
    let db = setup_test_db().await;
    // The title differs in more than case, so only the artist leads to it.
    let id = add_to_album(
        &db,
        "/music/dont.flac",
        ("Don’t Stop Me Now (Remastered 2011)", "Queen"),
        ("Jazz", "Queen"),
        209_000,
    )
    .await;
    let item = || online("x", "Don't Stop Me Now", "Queen, 324M views", Some(210_000));
    assert_eq!(matched_id(&db, item()).await, None);

    db.reconcile_library().await.unwrap();
    assert_eq!(matched_id(&db, item()).await, Some(id));
    // Without a length, and with another one, the tags say nothing.
    let mut unsure = item();
    unsure.duration_ms = None;
    assert_eq!(match_one(&db, unsure).await, None);
    let mut longer = item();
    longer.duration_ms = Some(240_000);
    assert_eq!(match_one(&db, longer).await, None);
}

#[tokio::test]
async fn a_page_of_results_is_answered_in_its_order() {
    let db = setup_test_db().await;
    let video = add_to_album(
        &db,
        "/music/perfect.opus",
        ("Ed Sheeran - Perfect (Official Music Video)", "Ed Sheeran"),
        ("Videos", "Ed Sheeran"),
        280_000,
    )
    .await;
    let creep = add_to_album(
        &db,
        "/music/creep.flac",
        ("Creep", "Radiohead"),
        ("Pablo Honey", "Radiohead"),
        238_000,
    )
    .await;
    add_to_album(
        &db,
        "/music/live.flac",
        ("Karma Police", "Radiohead"),
        ("Live in Berlin", "Radiohead"),
        262_000,
    )
    .await;
    db.reconcile_library().await.unwrap();

    let playlist = OnlineItem {
        kind: OnlineKind::Other,
        ..online("PL1", "Creep", "Radiohead", Some(238_000))
    };
    let found = db
        .match_online_items(vec![
            online("k", "Karma Police", "Radiohead", Some(262_000)),
            playlist,
            online(
                "p",
                "Ed Sheeran - Perfect (Official Music Video)",
                "Ed Sheeran, 4.2B views",
                Some(281_000),
            ),
            online("c", "Creep (Live)", "Radiohead", Some(238_000)),
            online("c", "Creep", "Radiohead", Some(239_000)),
            album("Pablo Honey", "Album • Radiohead • 1993"),
        ])
        .await
        .unwrap();
    let ids: Vec<Option<i64>> = found
        .iter()
        .map(|m| m.as_ref().and_then(|m| m.track_id))
        .collect();
    assert_eq!(ids, [None, None, Some(video), None, Some(creep), None]);
    assert_eq!(found[5].as_ref().unwrap().basis, MatchBasis::Album);
    assert_eq!(db.match_online_items(Vec::new()).await.unwrap(), []);
}

#[tokio::test]
async fn sorted_out_artists_find_an_album_spelled_another_way() {
    let db = setup_test_db().await;
    for (n, (title, artist)) in [
        ("Can’t Buy a Thrill", "Steely Dan"),
        ("Группа крови", "Кино"),
        ("Hot Space (2011 Remaster)", "Queen"),
    ]
    .into_iter()
    .enumerate()
    {
        let path = format!("/music/{n}.flac");
        add_to_album(&db, &path, ("Song", artist), (title, artist), 200_000).await;
    }
    db.reconcile_library().await.unwrap();

    for (title, subtitle, library) in [
        (
            "Can't Buy a Thrill",
            "Steely Dan, 1972",
            "Can’t Buy a Thrill",
        ),
        ("ГРУППА КРОВИ", "Кино", "Группа крови"),
        (
            "Hot Space",
            "Album • Queen • 1982",
            "Hot Space (2011 Remaster)",
        ),
    ] {
        let found = match_one(&db, album(title, subtitle)).await;
        assert_eq!(found.map(|m| m.title).as_deref(), Some(library), "{title}");
    }
    assert_eq!(match_one(&db, album("Hot Space", "Muse")).await, None);
}

#[tokio::test]
async fn an_album_answers_with_how_many_of_its_songs_are_there() {
    let db = setup_test_db().await;
    for (n, title) in ["Creep", "You"].iter().enumerate() {
        add_to_album(
            &db,
            &format!("/music/pablo/{n}.flac"),
            (title, "Radiohead"),
            ("Pablo Honey", "Radiohead"),
            200_000,
        )
        .await;
    }
    add_to_album(
        &db,
        "/music/other.flac",
        ("Intro", "Muse"),
        ("Pablo Honey", "Muse"),
        200_000,
    )
    .await;
    add_to_album(
        &db,
        "/music/mix.flac",
        ("Song", "Somebody"),
        ("Now 50", "Various Artists"),
        200_000,
    )
    .await;

    let found = match_one(&db, album("PABLO HONEY (Remastered)", "Album • Radiohead"))
        .await
        .unwrap();
    assert_eq!(found.basis, MatchBasis::Album);
    assert_eq!(found.track_count, Some(2));
    assert_eq!(found.track_id, None);
    assert!(found.album_id.is_some());
    assert_eq!(found.title, "Pablo Honey");
    assert_eq!(found.artist, "Radiohead");

    assert_eq!(match_one(&db, album("Pablo Honey", "Blur")).await, None);
    assert_eq!(match_one(&db, album("The Bends", "Radiohead")).await, None);
    assert_eq!(
        match_one(&db, album("Now 50", "Various Artists")).await,
        None
    );
}

#[tokio::test]
async fn tracks_are_found_by_origin_with_the_oldest_first() {
    let db = setup_test_db().await;
    let first = add(&db, "/music/first.opus", "first", "Artist").await;
    let second = add(&db, "/music/second.opus", "second", "Artist").await;
    let other = add(&db, "/music/other.opus", "other", "Artist").await;
    for (track, scope, id) in [
        (second, "", "vid"),
        (first, "", "vid"),
        (other, "", "unasked"),
        (other, "server", "vid"),
    ] {
        db.add_track_origins(track, "youtube", scope, &[id])
            .await
            .unwrap();
    }

    let found = db
        .get_tracks_by_origin("youtube", "", &["vid", "unknown"])
        .await
        .unwrap();

    assert_eq!(found.len(), 1);
    let ids: Vec<i64> = found["vid"].iter().map(|(track, _)| track.id).collect();
    assert_eq!(ids, [first, second]);
}

#[tokio::test]
async fn a_track_names_every_online_item_it_came_from() {
    let db = setup_test_db().await;
    let track = add(&db, "/music/song.opus", "song", "Artist").await;
    db.add_track_origins(track, "youtube", "", &["asked", "reported"])
        .await
        .unwrap();
    db.add_track_origins(track, "navidrome", "server", &["42"])
        .await
        .unwrap();

    let origins = db.get_track_origins(track, "youtube", "").await.unwrap();
    assert_eq!(origins, ["asked", "reported"]);
    let none = db
        .get_track_origins(track + 1, "youtube", "")
        .await
        .unwrap();
    assert!(none.is_empty());
}
