//! Reads that stand in for loading the whole library: artists, filter counts and list order.

mod common;

use common::{make_dummy_track, setup_test_db};
use domain::smart_playlist::{SmartRules, SmartSort, SmartSortField};
use std::collections::BTreeMap;
use storage::{
    ArtistSummary, Database, FacetColumn, FacetSelection, LibraryTrackQuery, TrackRecord,
};

async fn add(db: &Database, title: &str, artist: &str, edit: impl FnOnce(&mut TrackRecord)) -> i64 {
    let mut track = make_dummy_track(&format!("/m/{title}.flac"), title, artist);
    edit(&mut track);
    db.upsert_track(&track).await.unwrap()
}

async fn set_plays(db: &Database, id: i64, plays: i64, last_played_at: i64) {
    sqlx::query("UPDATE tracks SET play_count = ?1, last_played_at = ?2 WHERE id = ?3;")
        .bind(plays)
        .bind(last_played_at)
        .bind(id)
        .execute(db.pool())
        .await
        .unwrap();
}

fn ids_of(tracks: &[TrackRecord]) -> Vec<i64> {
    tracks.iter().map(|track| track.id).collect()
}

#[tokio::test]
async fn artists_have_totals_of_their_own_tracks_and_count_guest_tracks_apart() {
    let db = setup_test_db().await;
    let bare = db
        .upsert_album("Bare", "Aiko", None, None, None)
        .await
        .unwrap();
    let covered = db
        .upsert_album("Covered", "Aiko", None, Some("/c.jpg"), None)
        .await
        .unwrap();
    let second = add(&db, "second", "Aiko feat. Yui", |t| {
        t.album_id = Some(covered);
        t.track_no = Some(2);
    })
    .await;
    let first = add(&db, "first", "Aiko", |t| {
        t.album_id = Some(bare);
        t.disc_no = None;
        t.track_no = Some(1);
    })
    .await;
    set_plays(&db, first, 3, 100).await;
    set_plays(&db, second, 4, 100).await;
    db.reconcile_library().await.unwrap();
    // Scanned after the last regrouping, so it has no credits yet.
    let raw = add(&db, "raw", " Fresh ", |t| t.album_id = None).await;
    let nameless = add(&db, "nameless", "", |t| t.album_id = None).await;

    let artists: BTreeMap<String, ArtistSummary> = db
        .list_library_artists()
        .await
        .unwrap()
        .into_iter()
        .map(|artist| (artist.name.clone(), artist))
        .collect();
    let names: Vec<&str> = artists.keys().map(String::as_str).collect();
    assert_eq!(names, ["", "Aiko", "Fresh", "Yui"]);
    assert_eq!(
        artists["Aiko"],
        ArtistSummary {
            name: "Aiko".to_string(),
            track_count: 2,
            guest_count: 0,
            album_count: 2,
            play_count: 7,
            duration_ms: 360_000,
            cover_album_id: Some(covered),
        }
    );
    assert_eq!(
        artists["Yui"],
        ArtistSummary {
            name: "Yui".to_string(),
            track_count: 0,
            guest_count: 1,
            album_count: 0,
            play_count: 0,
            duration_ms: 0,
            cover_album_id: Some(covered),
        }
    );

    for (name, own, guest) in [
        ("Aiko", vec![first, second], vec![]),
        ("Yui", vec![], vec![second]),
        ("Fresh", vec![raw], vec![]),
        ("", vec![nameless], vec![]),
        ("Nobody", vec![], vec![]),
    ] {
        let tracks = db.get_artist_tracks(name).await.unwrap();
        assert_eq!(ids_of(&tracks.own), own, "{name}");
        assert_eq!(ids_of(&tracks.guest), guest, "{name}");
    }
}

fn counts<T: Ord + Clone>(column: &FacetColumn<T>) -> Vec<(T, u64)> {
    let mut values = column.values.clone();
    values.sort();
    values
}

fn named(values: &[(&str, u64)]) -> Vec<(String, u64)> {
    values.iter().map(|(v, n)| (v.to_string(), *n)).collect()
}

#[tokio::test]
async fn each_filter_column_counts_what_the_other_columns_leave() {
    let db = setup_test_db().await;
    let album = db
        .upsert_album("Nineties", "Aiko", Some(1994), None, None)
        .await
        .unwrap();
    add(&db, "a", "Aiko, Miwa", |t| {
        t.genre = Some("Jazz; Pop".to_string());
        t.album_id = Some(album);
    })
    .await;
    add(&db, "b", "Miwa", |t| {
        t.genre = Some("Jazz".to_string());
        t.format = "mp3".to_string();
        t.year = Some(2003);
    })
    .await;
    add(&db, "c", "Aiko", |t| {
        t.genre = Some("Rock".to_string());
        t.format = "MP3".to_string();
    })
    .await;
    db.reconcile_library().await.unwrap();

    let all = db.query_library_facets(FacetSelection::default());
    let all = all.await.unwrap();
    assert_eq!(all.genre.total, 3);
    assert_eq!(
        counts(&all.genre),
        named(&[("Jazz", 2), ("Pop", 1), ("Rock", 1)])
    );
    assert_eq!(counts(&all.artist), named(&[("Aiko", 2), ("Miwa", 2)]));
    assert_eq!(counts(&all.format), named(&[("FLAC", 1), ("MP3", 2)]));
    assert_eq!(counts(&all.album), [(album, 1)]);
    assert_eq!(counts(&all.decade), [(1990, 1), (2000, 1)]);
    assert!(!all.composer.in_library);

    let picked = FacetSelection {
        genre: Some("Jazz".to_string()),
        format: Some("MP3".to_string()),
        ..Default::default()
    };
    let left = db.query_library_facets(picked).await.unwrap();
    // The genres of the MP3 files, and the formats of the jazz tracks.
    assert_eq!(counts(&left.genre), named(&[("Jazz", 1), ("Rock", 1)]));
    assert_eq!(counts(&left.format), named(&[("FLAC", 1), ("MP3", 1)]));
    assert_eq!(left.artist.total, 1);
    assert_eq!(counts(&left.artist), named(&[("Miwa", 1)]));
    assert_eq!(counts(&left.decade), [(2000, 1)]);
    assert!(left.album.in_library && left.album.values.is_empty());
}

/// Forty tracks with many equal values, so that ties decide much of every order.
async fn varied_library(db: &Database) {
    let albums = [
        db.upsert_album("One", "Aiko", Some(1994), None, None)
            .await
            .unwrap(),
        db.upsert_album("Two", "Miwa", None, None, None)
            .await
            .unwrap(),
    ];
    for n in 0..40_i64 {
        let artist = ["Aiko", "Miwa", "aiko feat. Miwa"][(n % 3) as usize];
        let id = add(db, &format!("t{n}"), artist, |t| {
            // Every fifth track is a second copy of the one before it.
            t.title = format!("Song {}", if n % 5 == 4 { n - 1 } else { n } % 12);
            t.album_id = albums.get((n % 3) as usize).copied();
            t.track_no = (n % 4 != 0).then_some(n % 6);
            t.duration_ms = 1000 * (n % 7);
            t.file_size = 100 * (n % 5);
            t.bpm = (n % 4 != 1).then_some(100.0 + (n % 3) as f64);
            t.initial_key = (n % 5 != 0).then(|| ["8A", "Am", "3B"][(n % 3) as usize].to_string());
            t.genre = (n % 6 != 0).then(|| ["Jazz", "Pop"][(n % 2) as usize].to_string());
            t.year = (n % 5 == 0).then_some(2000 + n % 3);
        })
        .await;
        set_plays(db, id, n % 6, 1_000 * (n % 8)).await;
    }
    db.reconcile_library().await.unwrap();
}

/// The place found for every track of the list is the one it has on the pages.
async fn assert_same_order(db: &Database, q: LibraryTrackQuery) {
    let mut paged = Vec::new();
    for number in 1.. {
        let page = db
            .query_library_tracks(&LibraryTrackQuery {
                page: number,
                page_size: 7,
                ..q.clone()
            })
            .await
            .unwrap();
        paged.extend(ids_of(&page.tracks));
        if paged.len() as u64 >= page.total {
            break;
        }
    }
    assert!(paged.len() > 1, "{q:?} lists too little to have an order");
    assert_eq!(
        db.query_library_track_ids(&q).await.unwrap(),
        paged,
        "{q:?}"
    );
    let last = paged.len() - 1;
    for index in [0, last / 2, last] {
        let found = db.find_library_track_index(&q, paged[index]).await.unwrap();
        assert_eq!(found, Some(index as u64), "{q:?}");
    }
    assert_eq!(db.find_library_track_index(&q, -1).await.unwrap(), None);
}

#[tokio::test]
async fn a_whole_list_has_the_order_of_its_pages() {
    let db = setup_test_db().await;
    varied_library(&db).await;
    let rules = SmartRules {
        sort: Some(SmartSort {
            field: SmartSortField::PlayCount,
            descending: true,
        }),
        limit: Some(25),
        ..SmartRules::default()
    };
    let playlist = db
        .save_smart_playlist(None, "Most played", &rules)
        .await
        .unwrap();

    let sorts = [
        "default",
        "title",
        "artist",
        "album",
        "album_artist",
        "genre",
        "composer",
        "year",
        "track_no",
        "duration",
        "format",
        "quality",
        "bitrate",
        "bpm",
        "key",
        "plays",
        "play_time",
        "last_played",
        "rating",
        "added",
        "date",
        "file_size",
    ];
    for order in ["asc", "desc"] {
        for sort in sorts {
            let sorted = LibraryTrackQuery {
                sort_field: sort.to_string(),
                sort_order: order.to_string(),
                ..Default::default()
            };
            assert_same_order(&db, sorted.clone()).await;
            for group in ["album", "artist", "year"] {
                let grouped = LibraryTrackQuery {
                    group_by: Some(group.to_string()),
                    ..sorted.clone()
                };
                assert_same_order(&db, grouped).await;
            }
        }
        let default_order = LibraryTrackQuery {
            sort_order: order.to_string(),
            ..Default::default()
        };
        for smart in ["forgotten", "history", "top_played"] {
            let collection = LibraryTrackQuery {
                smart_filter: Some(smart.to_string()),
                ..default_order.clone()
            };
            assert_same_order(&db, collection).await;
        }
        let saved = LibraryTrackQuery {
            smart_playlist_id: Some(playlist),
            ..default_order.clone()
        };
        assert_same_order(&db, saved).await;
        let without_copies = LibraryTrackQuery {
            hide_duplicates: true,
            ..default_order
        };
        assert_same_order(&db, without_copies).await;
    }
}

#[tokio::test]
async fn an_artist_never_gets_the_picture_of_the_songs_without_an_album() {
    let db = setup_test_db().await;
    let mut albums = Vec::new();
    for title in ["Unknown Album", "Real"] {
        let album = db.upsert_album(title, "Aiko", None, Some("/c.jpg"), None);
        albums.push(album.await.unwrap());
    }
    add(&db, "a", "Aiko", |t| t.album_id = Some(albums[0])).await;
    add(&db, "b", "Aiko", |t| t.album_id = Some(albums[1])).await;
    add(&db, "c", "Yui", |t| t.album_id = Some(albums[0])).await;

    let covers: BTreeMap<String, Option<i64>> = db
        .list_library_artists()
        .await
        .unwrap()
        .into_iter()
        .map(|artist| (artist.name, artist.cover_album_id))
        .collect();
    assert_eq!(covers["Aiko"], Some(albums[1]));
    assert_eq!(covers["Yui"], None);
}
