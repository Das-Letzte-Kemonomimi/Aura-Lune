mod common;

use common::{artist_index, make_dummy_track, setup_test_db};
use storage::LibraryTrackQuery;

#[tokio::test]
async fn test_query_library_tracks_pagination_search_and_offsets() {
    let db = setup_test_db().await;
    let album_a = db
        .upsert_album("Alpha Album", "Aimer", Some(2020), None, None)
        .await
        .unwrap();
    let album_b = db
        .upsert_album("Beta Album", "ZUTOMAYO", Some(2023), None, None)
        .await
        .unwrap();

    for (path, title, artist, album_id, format, plays, fav) in [
        (
            "/m/1.flac",
            "Brave Shine",
            "Aimer",
            album_a,
            "FLAC",
            5,
            true,
        ),
        (
            "/m/2.flac",
            "Zankyou Sanka",
            "Aimer",
            album_a,
            "FLAC",
            10,
            false,
        ),
        ("/m/3.mp3", "Study Me", "ZUTOMAYO", album_b, "MP3", 2, true),
        (
            "/m/4.opus",
            "Kan Saete",
            "ZUTOMAYO",
            album_b,
            "OPUS",
            0,
            false,
        ),
    ] {
        let mut t = make_dummy_track(path, title, artist);
        t.album_id = Some(album_id);
        t.format = format.to_string();
        t.duration_ms = 180_000;
        let id = db.upsert_track(&t).await.unwrap();
        if fav {
            db.toggle_favorite(id).await.unwrap();
        }
        sqlx::query("UPDATE tracks SET play_count = ?1 WHERE id = ?2;")
            .bind(plays)
            .bind(id)
            .execute(db.pool())
            .await
            .unwrap();
    }

    let summary = db.library_summary().await.unwrap();
    assert_eq!(summary.total_tracks, 4);
    assert_eq!(summary.total_albums, 2);
    assert_eq!(summary.total_duration_ms, 720_000);

    // Pagination + letter offsets by title
    let page1 = db
        .query_library_tracks(&LibraryTrackQuery {
            sort_field: "title".to_string(),
            sort_order: "asc".to_string(),
            page: 1,
            page_size: 2,
            include_letter_offsets: true,
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(page1.total, 4);
    assert_eq!(page1.tracks.len(), 2);
    assert_eq!(page1.tracks[0].title, "Brave Shine");
    assert_eq!(page1.tracks[1].title, "Kan Saete");
    assert_eq!(
        page1.letter_offsets,
        vec![
            ("B".to_string(), 0),
            ("K".to_string(), 1),
            ("S".to_string(), 2),
            ("Z".to_string(), 3),
        ]
    );

    // Field search token
    let token_res = db
        .query_library_tracks(&LibraryTrackQuery {
            search: Some("artist:aimer format:flac".to_string()),
            page: 1,
            page_size: 50,
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(token_res.total, 2);

    // Smart filter: favorites
    let fav_res = db
        .query_library_tracks(&LibraryTrackQuery {
            smart_filter: Some("favorites".to_string()),
            page: 1,
            page_size: 50,
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(fav_res.total, 2);

    // Albums with stats
    let albums = db.list_albums_with_stats().await.unwrap();
    assert_eq!(albums.len(), 2);
    assert_eq!(albums[0].album.title, "Alpha Album");
    assert_eq!(albums[0].track_count, 2);
    assert_eq!(albums[0].duration_ms, 360_000);
    assert_eq!(albums[0].play_count, 15);
    assert_eq!(albums[0].heard_count, 2);

    // Single album track list
    let alb_tracks = db.list_tracks_by_album(album_a).await.unwrap();
    assert_eq!(alb_tracks.len(), 2);

    // Nothing to regroup when it is already done
    let _ = db.reconcile_library().await.unwrap();
    let second_pass = db.reconcile_library().await.unwrap();
    assert_eq!(second_pass.albums_regrouped, 0);

    // New tracks get their credits, older ones keep theirs
    let mut untouched = make_dummy_track("/m/5.flac", "Extra", "LiSA");
    untouched.album_id = Some(album_a);
    let extra_id = db.upsert_track(&untouched).await.unwrap();
    db.reconcile_library().await.unwrap();

    let mut new_track = make_dummy_track("/m/6.flac", "New Song", "Kenshi Yonezu");
    new_track.album_id = Some(album_b);
    let new_id = db.upsert_track(&new_track).await.unwrap();
    db.reconcile_library().await.unwrap();

    let index = artist_index(&db).await;
    assert!(
        index
            .iter()
            .any(|a| a.name == "LiSA" && a.primary_track_ids.contains(&extra_id))
    );
    assert!(
        index
            .iter()
            .any(|a| a.name == "Kenshi Yonezu" && a.primary_track_ids.contains(&new_id))
    );
}

/// Track with the fields the library filters read; everything else comes from the dummy track.
async fn add_track(
    db: &storage::Database,
    title: &str,
    artist: &str,
    album_id: Option<i64>,
    edit: impl FnOnce(&mut storage::TrackRecord),
) -> i64 {
    let mut track = make_dummy_track(&format!("/f/{title}.flac"), title, artist);
    track.album_id = album_id;
    edit(&mut track);
    db.upsert_track(&track).await.unwrap()
}

async fn titles(db: &storage::Database, query: LibraryTrackQuery) -> Vec<String> {
    let page = db
        .query_library_tracks(&LibraryTrackQuery {
            sort_field: "title".to_string(),
            page: 1,
            page_size: 50,
            ..query
        })
        .await
        .unwrap();
    page.tracks.into_iter().map(|t| t.title).collect()
}

#[tokio::test]
async fn filters_by_rating_tempo_decade_key_and_genre() {
    let db = setup_test_db().await;
    let album = db
        .upsert_album("Nineties", "Various", Some(1994), None, None)
        .await
        .unwrap();
    let a = add_track(&db, "a", "X", Some(album), |t| {
        t.bpm = Some(90.0);
        t.initial_key = Some("8A".to_string());
        t.genre = Some("J-Rock; Anime".to_string());
    })
    .await;
    let b = add_track(&db, "b", "X", None, |t| {
        t.year = Some(2003);
        t.bpm = Some(120.0);
        t.initial_key = Some("Am".to_string());
        t.genre = Some("Rock".to_string());
    })
    .await;
    add_track(&db, "c", "X", None, |_| {}).await;
    db.set_track_rating(a, 5).await.unwrap();
    db.set_track_rating(b, 3).await.unwrap();

    let min_rating = LibraryTrackQuery {
        min_rating: Some(4),
        ..Default::default()
    };
    assert_eq!(titles(&db, min_rating).await, ["a"]);

    // The upper end is exclusive, and an unknown tempo is outside every range.
    let below_120 = LibraryTrackQuery {
        max_bpm: Some(120.0),
        ..Default::default()
    };
    assert_eq!(titles(&db, below_120).await, ["a"]);
    let from_120 = LibraryTrackQuery {
        min_bpm: Some(120.0),
        ..Default::default()
    };
    assert_eq!(titles(&db, from_120).await, ["b"]);

    // The album's year stands in for a missing track year.
    let nineties = LibraryTrackQuery {
        decade: Some(1990),
        ..Default::default()
    };
    assert_eq!(titles(&db, nineties).await, ["a"]);

    // Both notations of A minor match, and a value that is no key matches nothing.
    let a_minor = LibraryTrackQuery {
        key: Some("8A".to_string()),
        ..Default::default()
    };
    assert_eq!(titles(&db, a_minor).await, ["a", "b"]);
    let no_key = LibraryTrackQuery {
        key: Some("???".to_string()),
        ..Default::default()
    };
    assert!(titles(&db, no_key).await.is_empty());

    // One genre of a multi-value tag matches as a whole, not as part of another name.
    let rock = LibraryTrackQuery {
        facet_genre: Some("Rock".to_string()),
        ..Default::default()
    };
    assert_eq!(titles(&db, rock).await, ["b"]);
    let anime = LibraryTrackQuery {
        facet_genre: Some("Anime".to_string()),
        ..Default::default()
    };
    assert_eq!(titles(&db, anime).await, ["a"]);
}

#[tokio::test]
async fn totals_and_groups_cover_matches_on_every_page() {
    let db = setup_test_db().await;
    let zeta = db
        .upsert_album("Zeta", "X", Some(2001), None, None)
        .await
        .unwrap();
    let alpha = db
        .upsert_album("Alpha", "Y", Some(2010), None, None)
        .await
        .unwrap();
    for (title, artist, album, track_no) in [
        ("z2", "X", Some(zeta), 2),
        ("z1", "X", Some(zeta), 1),
        ("a1", "Y", Some(alpha), 1),
        ("loose", "X", None, 1),
    ] {
        add_track(&db, title, artist, album, |t| {
            t.track_no = Some(track_no);
            t.duration_ms = 1000;
            t.file_size = 10;
        })
        .await;
    }
    let by_album = LibraryTrackQuery {
        sort_field: "default".to_string(),
        group_by: Some("album".to_string()),
        page: 1,
        page_size: 2,
        ..Default::default()
    };

    let page = db.query_library_tracks(&by_album).await.unwrap();
    assert_eq!((page.total, page.tracks.len()), (4, 2));
    assert_eq!((page.total_duration_ms, page.total_size_bytes), (4000, 40));
    let order: Vec<&str> = page.tracks.iter().map(|t| t.title.as_str()).collect();
    assert_eq!(order, ["a1", "z1"]);
    // Zeta continues on the next page: its total counts both tracks, `page_rows` only this one.
    let zeta_group = &page.groups[1];
    assert_eq!(zeta_group.key, zeta.to_string());
    assert_eq!((zeta_group.track_count, zeta_group.page_rows), (2, 1));

    let one_group = db
        .query_library_tracks(&LibraryTrackQuery {
            group_key: Some(zeta.to_string()),
            page_size: 50,
            ..by_album.clone()
        })
        .await
        .unwrap();
    assert_eq!(one_group.total, 2);

    let by_year = db
        .query_library_tracks(&LibraryTrackQuery {
            group_by: Some("year".to_string()),
            page_size: 50,
            ..by_album
        })
        .await
        .unwrap();
    let years: Vec<&str> = by_year.groups.iter().map(|g| g.key.as_str()).collect();
    assert_eq!(years, ["2010", "2001", ""]);
}

#[tokio::test]
async fn facet_whitespace_camelot_key_sort_and_hires_threshold() {
    let db = setup_test_db().await;
    add_track(&db, "k10a", "A", None, |t| {
        t.initial_key = Some("10A".to_string());
        t.genre = Some(" Rock ;  Pop ".to_string());
        t.composer = Some(" Yuki Kajiura ;  Sawano ".to_string());
        t.bit_depth = Some(16);
        t.sample_rate = 64_000;
    })
    .await;
    add_track(&db, "k2a", "A", None, |t| {
        t.initial_key = Some("2A".to_string());
        t.genre = Some(" Ambient ".to_string());
        t.bit_depth = Some(16);
        t.sample_rate = 88_200;
    })
    .await;
    add_track(&db, "kam", "A", None, |t| {
        t.initial_key = Some("Am".to_string());
        t.bit_depth = Some(24);
        t.sample_rate = 48_000;
    })
    .await;

    // Facets normalize whitespace around `;` and leading/trailing spaces.
    assert_eq!(
        titles(
            &db,
            LibraryTrackQuery {
                facet_genre: Some("Pop".to_string()),
                ..Default::default()
            }
        )
        .await,
        ["k10a"]
    );
    assert_eq!(
        titles(
            &db,
            LibraryTrackQuery {
                facet_genre: Some("Ambient".to_string()),
                ..Default::default()
            }
        )
        .await,
        ["k2a"]
    );
    assert_eq!(
        titles(
            &db,
            LibraryTrackQuery {
                facet_composer: Some("Sawano".to_string()),
                ..Default::default()
            }
        )
        .await,
        ["k10a"]
    );

    // Key sort follows Camelot wheel order (2A < 8A/Am < 10A), not ASCII ("10A" < "2A").
    let by_key_asc = db
        .query_library_tracks(&LibraryTrackQuery {
            sort_field: "key".to_string(),
            sort_order: "asc".to_string(),
            page: 1,
            page_size: 50,
            ..Default::default()
        })
        .await
        .unwrap();
    let key_order: Vec<&str> = by_key_asc.tracks.iter().map(|t| t.title.as_str()).collect();
    assert_eq!(key_order, ["k2a", "kam", "k10a"]);

    // Hi-Res matches 24-bit or >= 88.2 kHz (excluding 16-bit / 64 kHz).
    let hires = LibraryTrackQuery {
        smart_filter: Some("hires".to_string()),
        ..Default::default()
    };
    assert_eq!(titles(&db, hires).await, ["k2a", "kam"]);
}

#[tokio::test]
async fn the_album_of_songs_without_an_album_is_marked_as_a_placeholder() {
    let db = storage::Database::new_in_memory().await.unwrap();
    for title in ["Unknown Album", "÷"] {
        db.upsert_album(title, "Artist", None, None, None)
            .await
            .unwrap();
    }
    let marked: Vec<(String, bool)> = db
        .list_albums_with_stats()
        .await
        .unwrap()
        .into_iter()
        .map(|entry| (entry.album.title, entry.is_placeholder))
        .collect();
    assert_eq!(
        marked,
        [
            ("Unknown Album".to_string(), true),
            ("÷".to_string(), false)
        ]
    );
}

#[tokio::test]
async fn an_album_has_mixed_covers_only_when_its_pictures_differ() {
    let db = storage::Database::new_in_memory().await.unwrap();
    for (title, hashes) in [
        ("Different", [Some("a"), Some("b"), None]),
        ("Partly", [Some("a"), None, None]),
        ("Same", [Some("a"), Some("a"), Some("a")]),
        ("Without", [None, None, None]),
    ] {
        common::add_album_with_pictures(&db, title, &hashes).await;
    }
    let mixed: Vec<(String, bool)> = db
        .list_albums_with_stats()
        .await
        .unwrap()
        .into_iter()
        .map(|entry| (entry.album.title, entry.mixed_covers))
        .collect();
    let expected = [
        ("Different", true),
        ("Partly", false),
        ("Same", false),
        ("Without", false),
    ];
    assert_eq!(
        mixed,
        expected.map(|(title, is_mixed)| (title.to_string(), is_mixed))
    );
}

/// In an album with different pictures a song shows its own, and one without any that of the album.
#[tokio::test]
async fn a_song_uses_the_album_cover_unless_its_picture_differs() {
    let db = storage::Database::new_in_memory().await.unwrap();
    for (title, hashes, uses_album) in [
        (
            "Different",
            [Some("a"), Some("b"), None],
            [false, false, true],
        ),
        ("Same", [Some("a"), Some("a"), None], [true, true, true]),
    ] {
        let (_, ids) = common::add_album_with_pictures(&db, title, &hashes).await;
        for (id, uses_album) in ids.into_iter().zip(uses_album) {
            let (_, cover) = db.get_track_cover_paths(id).await.unwrap().unwrap();
            assert_eq!(
                cover,
                uses_album.then(|| format!("/{title}.jpg")),
                "{title} {id}"
            );
        }
    }
}

/// Every bucket of the A–Z rail has to point at its first row in the list as it is shown.
#[tokio::test]
async fn letter_offsets_follow_the_order_of_the_list() {
    let db = setup_test_db().await;
    let names = [
        "2Pac",
        "50 Cent",
        "(G)I-DLE",
        "",
        " Leading Space",
        "_underscore",
        "Aimer",
        "abba",
        "Banks",
        "beck",
        "zebra",
        "Zutomayo",
        "~tilde",
        "Édith",
        "Łona",
        "ヨルシカ",
        "Кино",
    ];
    for (i, name) in names.iter().enumerate() {
        let track = make_dummy_track(&format!("/m/{i}.flac"), name, name);
        let id = db.upsert_track(&track).await.unwrap();
        if i % 2 == 0 {
            db.toggle_favorite(id).await.unwrap();
        }
    }

    for field in ["title", "artist", "default"] {
        for order in ["asc", "desc"] {
            for smart_filter in [None, Some("favorites".to_string())] {
                let page = db
                    .query_library_tracks(&LibraryTrackQuery {
                        sort_field: field.to_string(),
                        sort_order: order.to_string(),
                        smart_filter,
                        page: 1,
                        page_size: 100,
                        include_letter_offsets: true,
                        ..Default::default()
                    })
                    .await
                    .unwrap();
                let mut expected: Vec<(String, u64)> = Vec::new();
                for (row, track) in page.tracks.iter().enumerate() {
                    let name = if field == "title" {
                        &track.title
                    } else {
                        &track.artist
                    };
                    let bucket = match name.chars().next() {
                        Some(first) if first.is_ascii_alphabetic() => {
                            first.to_ascii_uppercase().to_string()
                        }
                        _ => "#".to_string(),
                    };
                    if !expected.iter().any(|(seen, _)| *seen == bucket) {
                        expected.push((bucket, row as u64));
                    }
                }
                assert!(expected.len() > 2);
                assert_eq!(page.letter_offsets, expected, "{field} {order}");
            }
        }
    }
}
