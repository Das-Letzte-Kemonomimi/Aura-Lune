mod common;

use domain::queue::{LoopMode, PlaybackQueue, QueueItem};
use storage::{Database, TrackRecord};

fn make_dummy_track(path: &str, title: &str, artist: &str) -> TrackRecord {
    TrackRecord {
        id: 0,
        path: path.to_string(),
        title: title.to_string(),
        artist: artist.to_string(),
        album_artist: None,
        album_id: None,
        disc_no: Some(1),
        track_no: Some(1),
        duration_ms: 180_000,
        format: "FLAC".to_string(),
        sample_rate: 44100,
        channels: 2,
        bit_depth: Some(16),
        file_size: 10_000_000,
        modified_time: 1700000000,
        is_favorite: None,
        play_count: None,
        last_played_at: None,
        total_play_time_ms: None,
        bpm: None,
        initial_key: None,
        replaygain_track_gain: None,
        replaygain_track_peak: None,
        rating: None,
        added_at: None,
        genre: None,
        tag_version: None,
        album_artist_tag: None,
        is_compilation: None,
        audio_md5: None,
        year: None,
        composer: None,
        source: None,
        source_url: None,
        cover_hash: None,
    }
}

#[tokio::test]
async fn test_queue_state_persistence_and_restoration() {
    let db = Database::new_in_memory()
        .await
        .expect("DB should initialize");

    let item1 = QueueItem {
        id: "item-1".to_string(),
        track_id: Some(101),
        uri: "file:///music/song1.flac".to_string(),
        title: "Song 1".to_string(),
        artist: "Artist 1".to_string(),
        album: Some("Album 1".to_string()),
        duration_ms: 210_000,
    };
    let item2 = QueueItem {
        id: "item-2".to_string(),
        track_id: Some(102),
        uri: "file:///music/song2.flac".to_string(),
        title: "Song 2".to_string(),
        artist: "Artist 2".to_string(),
        album: Some("Album 2".to_string()),
        duration_ms: 195_000,
    };

    let original_queue = PlaybackQueue {
        items: vec![item1, item2],
        current_index: Some(1),
        loop_mode: LoopMode::Queue,
        shuffle: true,
        shuffle_order: vec![1, 0],
        shuffle_cursor: 0,
        active_stream: None,
        items_revision: 0,
        vacated_slot: None,
        cleared_by_user: false,
    };

    // Save state
    db.save_queue_state(&original_queue)
        .await
        .expect("save queue state");

    // Load state
    let loaded_queue = db
        .load_queue_state()
        .await
        .expect("load queue state")
        .expect("queue should exist");

    assert_eq!(loaded_queue.items.len(), 2);
    assert_eq!(loaded_queue.items[0].title, "Song 1");
    assert_eq!(loaded_queue.items[1].title, "Song 2");
    assert_eq!(loaded_queue.current_index, Some(1));
    assert_eq!(loaded_queue.loop_mode, LoopMode::Queue);
    assert!(loaded_queue.shuffle);
    assert_eq!(loaded_queue.shuffle_order, vec![1, 0]);
}

#[tokio::test]
async fn test_playlist_tracks_keep_order_and_full_track_columns() {
    let db = setup_test_db().await;
    let pl = db.create_playlist("Order").await.unwrap();
    let a = db
        .upsert_track(&make_dummy_track("/m/1.flac", "One", "A"))
        .await
        .unwrap();
    let b = db
        .upsert_track(&make_dummy_track("/m/2.flac", "Two", "A"))
        .await
        .unwrap();
    let c = db
        .upsert_track(&make_dummy_track("/m/3.flac", "Three", "A"))
        .await
        .unwrap();
    for id in [a, b, c] {
        db.add_track_to_playlist(pl, id).await.unwrap();
    }
    assert!(db.toggle_favorite(b).await.unwrap());

    db.remove_track_from_playlist(pl, 0, a).await.unwrap();
    let d = db
        .upsert_track(&make_dummy_track("/m/4.flac", "Four", "A"))
        .await
        .unwrap();
    db.add_track_to_playlist(pl, d).await.unwrap();

    let tracks = db.get_playlist_tracks(pl).await.unwrap();
    let titles: Vec<_> = tracks.iter().map(|t| t.title.as_str()).collect();
    assert_eq!(
        titles,
        ["Two", "Three", "Four"],
        "a new track goes to the end"
    );
    assert_eq!(
        tracks[0].is_favorite,
        Some(true),
        "playlists also return the favourite/rating columns"
    );
}

#[tokio::test]
async fn test_toggle_favorite_flips_and_reports_state() {
    let db = setup_test_db().await;
    let id = db
        .upsert_track(&make_dummy_track("/m/fav.flac", "F", "A"))
        .await
        .unwrap();
    assert!(db.toggle_favorite(id).await.unwrap());
    assert!(!db.toggle_favorite(id).await.unwrap());
    assert!(
        !db.toggle_favorite(9_999).await.unwrap(),
        "missing track → false, no error"
    );
}

#[tokio::test]
async fn test_duplicate_groups_are_case_insensitive_and_best_quality_first() {
    let db = setup_test_db().await;
    let mut mp3 = make_dummy_track("/m/song.mp3", "Song", "Band");
    mp3.format = "MP3".into();
    let mut flac = make_dummy_track("/m/song.flac", "  song ", "BAND");
    flac.format = "FLAC".into();
    db.upsert_track(&mp3).await.unwrap();
    db.upsert_track(&flac).await.unwrap();
    db.upsert_track(&make_dummy_track("/m/other.flac", "Other", "Band"))
        .await
        .unwrap();

    let groups = db.find_duplicate_tracks().await.unwrap();
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].count, 2);
    assert_eq!(groups[0].tracks.len(), 2);
    assert_eq!(groups[0].tracks[0].format, "FLAC");
}

#[tokio::test]
async fn test_queue_cursor_only_save_preserves_items_and_overlays_cursor() {
    let db = setup_test_db().await;
    let empty_cursor = storage::QueueCursorState {
        current_index: Some(0),
        loop_mode: LoopMode::None,
        shuffle: false,
        shuffle_cursor: 0,
        vacated_slot: None,
    };
    assert!(
        !db.save_queue_cursor(&empty_cursor).await.unwrap(),
        "cursor save without an existing queue row signals caller to write full queue"
    );

    let queue = PlaybackQueue {
        items: vec![
            QueueItem {
                id: "q1".into(),
                track_id: Some(1),
                uri: "file:///one.flac".into(),
                title: "One".into(),
                artist: "A".into(),
                album: None,
                duration_ms: 10_000,
            },
            QueueItem {
                id: "q2".into(),
                track_id: Some(2),
                uri: "file:///two.flac".into(),
                title: "Two".into(),
                artist: "B".into(),
                album: None,
                duration_ms: 20_000,
            },
        ],
        current_index: Some(0),
        loop_mode: LoopMode::None,
        shuffle: false,
        shuffle_order: vec![0, 1],
        shuffle_cursor: 0,
        active_stream: None,
        items_revision: 0,
        vacated_slot: None,
        cleared_by_user: false,
    };
    db.save_queue_state(&queue).await.unwrap();

    let updated_cursor = storage::QueueCursorState {
        current_index: Some(1),
        loop_mode: LoopMode::Track,
        shuffle: true,
        shuffle_cursor: 1,
        vacated_slot: None,
    };
    assert!(db.save_queue_cursor(&updated_cursor).await.unwrap());

    let restored = db
        .load_queue_state()
        .await
        .unwrap()
        .expect("restored queue");
    assert_eq!(restored.items.len(), 2);
    assert_eq!(restored.items[1].id, "q2");
    assert_eq!(restored.current_index, Some(1));
    assert_eq!(restored.loop_mode, LoopMode::Track);
    assert!(restored.shuffle);
    assert_eq!(restored.shuffle_cursor, 1);
}

async fn setup_test_db() -> Database {
    Database::new_in_memory().await.expect("in-memory database")
}

async fn playlist_with(db: &Database, titles: &[&str]) -> (i64, Vec<i64>) {
    let pl = db.create_playlist("Dupes").await.unwrap();
    let mut ids = Vec::new();
    for title in titles {
        let id = db
            .upsert_track(&make_dummy_track(&format!("/m/{title}.flac"), title, "A"))
            .await
            .unwrap();
        ids.push(id);
    }
    (pl, ids)
}

async fn playlist_ids(db: &Database, playlist: i64) -> Vec<i64> {
    db.get_playlist_tracks(playlist)
        .await
        .unwrap()
        .iter()
        .map(|t| t.id)
        .collect()
}

#[tokio::test]
async fn remove_track_from_playlist_removes_only_the_chosen_copy() {
    let db = setup_test_db().await;
    let (pl, ids) = playlist_with(&db, &["A", "B"]).await;
    let (a, b) = (ids[0], ids[1]);
    for id in [a, b, a] {
        db.add_track_to_playlist(pl, id).await.unwrap();
    }

    db.remove_track_from_playlist(pl, 2, a).await.unwrap();

    assert_eq!(playlist_ids(&db, pl).await, [a, b]);
}

#[tokio::test]
async fn remove_track_from_playlist_keeps_the_other_copy_when_removing_the_first() {
    let db = setup_test_db().await;
    let (pl, ids) = playlist_with(&db, &["A", "B"]).await;
    let (a, b) = (ids[0], ids[1]);
    for id in [a, b, a] {
        db.add_track_to_playlist(pl, id).await.unwrap();
    }

    db.remove_track_from_playlist(pl, 0, a).await.unwrap();

    assert_eq!(playlist_ids(&db, pl).await, [b, a]);
}

#[tokio::test]
async fn remove_track_from_playlist_renumbers_positions_without_gaps() {
    let db = setup_test_db().await;
    let (pl, ids) = playlist_with(&db, &["A", "B"]).await;
    let (a, b) = (ids[0], ids[1]);
    for id in [a, b, a, b] {
        db.add_track_to_playlist(pl, id).await.unwrap();
    }

    db.remove_track_from_playlist(pl, 1, b).await.unwrap();
    // A new entry lands right after the renumbered ones, and the next removal still hits the right row.
    db.add_track_to_playlist(pl, b).await.unwrap();
    db.remove_track_from_playlist(pl, 3, b).await.unwrap();

    assert_eq!(playlist_ids(&db, pl).await, [a, a, b]);
}

#[tokio::test]
async fn remove_track_from_playlist_deletes_nothing_when_the_track_does_not_match() {
    let db = setup_test_db().await;
    let (pl, ids) = playlist_with(&db, &["A", "B"]).await;
    let (a, b) = (ids[0], ids[1]);
    for id in [a, b] {
        db.add_track_to_playlist(pl, id).await.unwrap();
    }

    assert!(db.remove_track_from_playlist(pl, 0, b).await.is_err());
    assert!(db.remove_track_from_playlist(pl, 5, a).await.is_err());

    assert_eq!(playlist_ids(&db, pl).await, [a, b]);
}

#[tokio::test]
async fn test_queue_cursor_overlay_carries_the_vacated_slot() {
    let db = setup_test_db().await;
    let mut queue = PlaybackQueue::new();
    queue.set_items(
        (0..3)
            .map(|i| QueueItem {
                id: format!("q{i}"),
                track_id: Some(i),
                uri: format!("file:///{i}.flac"),
                title: format!("T{i}"),
                artist: "A".into(),
                album: None,
                duration_ms: 1000,
            })
            .collect(),
        Some(1),
    );
    queue.remove_item("q1");
    assert_eq!(queue.vacated_slot, Some(1));
    db.save_queue_state(&queue).await.unwrap();
    assert_eq!(
        db.load_queue_state().await.unwrap().unwrap().vacated_slot,
        Some(1)
    );

    // The next track starts: the cursor save must clear the stored slot again.
    let cursor = storage::QueueCursorState {
        current_index: Some(1),
        loop_mode: LoopMode::None,
        shuffle: false,
        shuffle_cursor: 0,
        vacated_slot: None,
    };
    assert!(db.save_queue_cursor(&cursor).await.unwrap());
    let restored = db.load_queue_state().await.unwrap().unwrap();
    assert_eq!(restored.current_index, Some(1));
    assert_eq!(restored.vacated_slot, None);
}

#[tokio::test]
async fn insert_track_into_playlist_puts_a_removed_entry_back_where_it_was() {
    let db = setup_test_db().await;
    let (pl, ids) = playlist_with(&db, &["A", "B", "C"]).await;
    for id in &ids {
        db.add_track_to_playlist(pl, *id).await.unwrap();
    }
    db.remove_track_from_playlist(pl, 1, ids[1]).await.unwrap();
    assert_eq!(playlist_ids(&db, pl).await, [ids[0], ids[2]]);

    db.insert_track_into_playlist(pl, 1, ids[1]).await.unwrap();

    assert_eq!(playlist_ids(&db, pl).await, ids);
}

#[tokio::test]
async fn insert_track_into_playlist_works_at_both_ends_and_keeps_duplicates() {
    let db = setup_test_db().await;
    let (pl, ids) = playlist_with(&db, &["A", "B"]).await;
    let (a, b) = (ids[0], ids[1]);
    db.add_track_to_playlist(pl, a).await.unwrap();

    db.insert_track_into_playlist(pl, 0, b).await.unwrap();
    db.insert_track_into_playlist(pl, 2, a).await.unwrap();
    db.insert_track_into_playlist(pl, 99, b).await.unwrap(); // past the end appends

    assert_eq!(playlist_ids(&db, pl).await, [b, a, a, b]);
}

#[tokio::test]
async fn insert_track_into_playlist_keeps_positions_contiguous_for_later_adds() {
    let db = setup_test_db().await;
    let (pl, ids) = playlist_with(&db, &["A", "B", "C"]).await;
    db.add_track_to_playlist(pl, ids[0]).await.unwrap();
    db.add_track_to_playlist(pl, ids[2]).await.unwrap();

    db.insert_track_into_playlist(pl, 1, ids[1]).await.unwrap();
    db.add_track_to_playlist(pl, ids[0]).await.unwrap();

    assert_eq!(
        playlist_ids(&db, pl).await,
        [ids[0], ids[1], ids[2], ids[0]]
    );
}

#[tokio::test]
async fn list_playlists_collects_unique_covers_artists_duration_and_pin_order() {
    let db = setup_test_db().await;
    let alb1 = db
        .upsert_album(
            "Album 1",
            "Band One",
            Some(2022),
            Some("/covers/a1.jpg"),
            None,
        )
        .await
        .unwrap();
    let alb2 = db
        .upsert_album(
            "Album 2",
            "Band Two",
            Some(2023),
            Some("/covers/a2.jpg"),
            None,
        )
        .await
        .unwrap();
    let alb3 = db
        .upsert_album(
            "Album 3",
            "Band Three",
            Some(2024),
            Some("/covers/a3.jpg"),
            None,
        )
        .await
        .unwrap();
    let alb4 = db
        .upsert_album(
            "Album 4",
            "Band Four",
            Some(2025),
            Some("/covers/a4.jpg"),
            None,
        )
        .await
        .unwrap();
    let alb5 = db
        .upsert_album(
            "Album 5",
            "Band Five",
            Some(2026),
            Some("/covers/a5.jpg"),
            None,
        )
        .await
        .unwrap();

    let mut t1 = make_dummy_track("/m/c1.flac", "T1", "Kessoku Band");
    t1.album_id = Some(alb1);
    t1.duration_ms = 120_000;
    t1.bit_depth = Some(24);
    let mut t2 = make_dummy_track("/m/c2.flac", "T2", "kessoku band");
    t2.album_id = Some(alb1); // same album -> cover should NOT repeat
    t2.duration_ms = 60_000;
    let mut t3 = make_dummy_track("/m/c3.flac", "T3", "Yoasobi");
    t3.album_id = Some(alb2);
    t3.duration_ms = 90_000;
    let mut t4 = make_dummy_track("/m/c4.flac", "T4", "ReoNa");
    t4.album_id = Some(alb3);
    t4.duration_ms = 80_000;
    let mut t5 = make_dummy_track("/m/c5.flac", "T5", "Aimer");
    t5.album_id = Some(alb4);
    t5.duration_ms = 70_000;
    let mut t6 = make_dummy_track("/m/c6.flac", "T6", "LiSA");
    t6.album_id = Some(alb5);
    t6.duration_ms = 50_000;

    let mut tids = Vec::new();
    for tr in [t1, t2, t3, t4, t5, t6] {
        tids.push(db.upsert_track(&tr).await.unwrap());
    }

    let pl_unpinned = db
        .create_playlist_with_details("Unpinned Mix", "Late night drive", false)
        .await
        .unwrap();
    let pl_pinned = db
        .create_playlist_with_details("Pinned Gems", "Top favorites", true)
        .await
        .unwrap();
    db.add_tracks_to_playlist(pl_unpinned, &tids).await.unwrap();

    let all = db.list_playlists().await.unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(all[0].id, pl_pinned, "pinned playlist sorts first");
    assert!(all[0].pinned);

    let u = &all[1];
    assert_eq!(u.id, pl_unpinned);
    assert_eq!(u.description, "Late night drive");
    assert_eq!(u.track_count, 6);
    assert_eq!(u.total_duration_ms, 470_000);
    assert!(u.has_hi_res);
    assert_eq!(
        u.cover_urls,
        [
            "/covers/a1.jpg",
            "/covers/a2.jpg",
            "/covers/a3.jpg",
            "/covers/a4.jpg"
        ]
    );
    assert_eq!(u.cover_album_ids, [alb1, alb2, alb3, alb4]);
    assert_eq!(u.preview_artists, ["Kessoku Band", "Yoasobi", "ReoNa"]);
}

#[tokio::test]
async fn edit_pin_move_bulk_remove_replace_duplicate_and_cover_work() {
    let db = setup_test_db().await;
    let (pl, ids) = playlist_with(&db, &["A", "B", "C", "D"]).await;
    // Include duplicate of A to ensure index-based move/remove works accurately.
    db.add_tracks_to_playlist(pl, &[ids[0], ids[1], ids[2], ids[0], ids[3]])
        .await
        .unwrap();

    // Update details & duplicate name validation
    let other = db.create_playlist("Taken").await.unwrap();
    assert!(
        db.update_playlist_details(pl, "Taken", "Desc", true)
            .await
            .is_err()
    );
    db.update_playlist_details(pl, "Renamed", "New description", true)
        .await
        .unwrap();
    db.set_playlist_pinned(other, true).await.unwrap();

    // Move multiple selected entries [0, 2] to end (insert_slot = 5)
    let moved = db.move_playlist_tracks(pl, &[0, 2], 5).await.unwrap();
    assert_eq!(moved, [ids[1], ids[0], ids[3], ids[0], ids[2]]);

    // Bulk remove indices [1, 3] (both are ids[0])
    let removed = db.remove_tracks_from_playlist(pl, &[3, 1]).await.unwrap();
    assert_eq!(removed, [(1, ids[0]), (3, ids[0])]);
    assert_eq!(playlist_ids(&db, pl).await, [ids[1], ids[3], ids[2]]);

    // Cover path + orphan reference counting
    assert_eq!(
        db.set_playlist_cover_path(pl, Some("abc123.png"))
            .await
            .unwrap(),
        None
    );
    assert_eq!(
        db.count_playlists_using_cover("abc123.png").await.unwrap(),
        1
    );

    // Duplicate inherits description, cover_path, and ordered tracks, with pinned = false
    let copy_id = db.duplicate_playlist(pl, "Renamed (Copy)").await.unwrap();
    assert_eq!(
        db.count_playlists_using_cover("abc123.png").await.unwrap(),
        2
    );
    assert_eq!(playlist_ids(&db, copy_id).await, [ids[1], ids[3], ids[2]]);

    let list = db.list_playlists().await.unwrap();
    let copy = list.iter().find(|p| p.id == copy_id).unwrap();
    assert_eq!(copy.description, "New description");
    assert_eq!(copy.custom_cover_url.as_deref(), Some("abc123.png"));
    assert!(!copy.pinned);

    // Replace tracks on copy
    db.replace_playlist_tracks(copy_id, &[ids[2], ids[1]])
        .await
        .unwrap();
    assert_eq!(playlist_ids(&db, copy_id).await, [ids[2], ids[1]]);

    // Clearing cover on original keeps copy reference intact
    assert_eq!(
        db.set_playlist_cover_path(pl, None)
            .await
            .unwrap()
            .as_deref(),
        Some("abc123.png")
    );
    assert_eq!(
        db.count_playlists_using_cover("abc123.png").await.unwrap(),
        1
    );
}

/// The previews come from the whole playlist, not only from its first few tracks.
#[tokio::test]
async fn playlist_previews_show_the_first_different_covers_and_artists() {
    let db = setup_test_db().await;
    let playlist = db.create_playlist("Mix").await.unwrap();
    let mut track_ids = Vec::new();
    let mut albums = Vec::new();
    for (number, (artist, cover)) in [
        ("Żółć", Some("a.jpg")),
        ("żółć", Some("a.jpg")), // another spelling, and another album with the same cover
        ("Aimer", None),
        ("aimer", Some("  ")),
        ("  ", Some("b.jpg")),
        ("Beatles", Some("c.jpg")),
        ("Cher", Some("d.jpg")),
        ("Dio", Some("e.jpg")),
    ]
    .into_iter()
    .enumerate()
    {
        let album = db
            .upsert_album(&format!("Album {number}"), artist, None, cover, None)
            .await
            .unwrap();
        albums.push(album);
        for copy in 0..10 {
            let mut track = make_dummy_track(&format!("/m/{number}-{copy}.flac"), "Song", artist);
            track.album_id = Some(album);
            track_ids.push(db.upsert_track(&track).await.unwrap());
        }
    }
    db.add_tracks_to_playlist(playlist, &track_ids[..40])
        .await
        .unwrap();
    db.add_tracks_to_playlist(playlist, &track_ids[40..])
        .await
        .unwrap();

    let shown = db.list_playlists().await.unwrap().remove(0);
    assert_eq!(shown.track_count, 80);
    assert_eq!(shown.cover_urls, ["a.jpg", "b.jpg", "c.jpg", "d.jpg"]);
    assert_eq!(
        shown.cover_album_ids,
        [albums[0], albums[4], albums[5], albums[6]]
    );
    assert_eq!(shown.preview_artists, ["Żółć", "Aimer", "Beatles"]);
    let order: Vec<i64> = db
        .get_playlist_tracks(playlist)
        .await
        .unwrap()
        .iter()
        .map(|track| track.id)
        .collect();
    assert_eq!(order, track_ids);

    let copy = db.duplicate_playlist(playlist, "Copy").await.unwrap();
    assert_eq!(db.get_playlist_tracks(copy).await.unwrap().len(), 80);
}

/// Songs without an album share one album row, but not a cover.
#[tokio::test]
async fn playlist_previews_show_the_own_cover_of_each_song_without_an_album() {
    let db = setup_test_db().await;
    let playlist = db.create_playlist("Mix").await.unwrap();
    let mut albums = Vec::new();
    for (title, cover) in [
        ("Unknown Album", Some("first-song.jpg")),
        ("Album", Some("album.jpg")),
    ] {
        let album = db.upsert_album(title, "Artist", None, cover, None).await;
        albums.push(album.unwrap());
    }
    let mut ids = Vec::new();
    for (number, album) in [0, 1, 1, 0, 0].into_iter().enumerate() {
        let mut track = make_dummy_track(&format!("/m/{number}.m4a"), "Song", "Artist");
        track.album_id = Some(albums[album]);
        track.modified_time = 100 + number as i64;
        track.file_size = 7;
        ids.push(db.upsert_track(&track).await.unwrap());
    }
    // The same song twice counts once.
    ids.insert(1, ids[0]);
    db.add_tracks_to_playlist(playlist, &ids).await.unwrap();

    let own = |track_id, modified_time| {
        Some(domain::playlist::TrackCoverRef {
            track_id,
            modified_time,
            file_size: 7,
        })
    };
    let shown = db.list_playlists().await.unwrap().remove(0);
    assert_eq!(
        shown.cover_album_ids,
        [albums[0], albums[1], albums[0], albums[0]]
    );
    assert_eq!(
        shown.cover_tracks,
        [own(ids[0], 100), None, own(ids[4], 103), own(ids[5], 104)]
    );
    assert_eq!(shown.cover_urls.len(), 4);
    assert_eq!(shown.cover_urls[1], "album.jpg");
}

/// Only loading a cover tells whether a song has one, so there must be others to fall back to.
#[tokio::test]
async fn songs_without_an_album_never_push_album_covers_out_of_the_previews() {
    let db = setup_test_db().await;
    let playlist = db.create_playlist("Mix").await.unwrap();
    let unknown = db.upsert_album("Unknown Album", "Artist", None, None, None);
    let unknown = unknown.await.unwrap();
    let mut ids = Vec::new();
    for number in 0..20 {
        let mut track = make_dummy_track(&format!("/m/{number}.wav"), "Song", "Artist");
        track.album_id = Some(unknown);
        ids.push(db.upsert_track(&track).await.unwrap());
    }
    for number in 0..5 {
        let (title, cover) = (format!("Album {number}"), format!("{number}.jpg"));
        let album = db.upsert_album(&title, "Artist", None, Some(&cover), None);
        let mut track = make_dummy_track(&format!("/m/{title}.flac"), "Song", "Artist");
        track.album_id = Some(album.await.unwrap());
        ids.push(db.upsert_track(&track).await.unwrap());
    }
    db.add_tracks_to_playlist(playlist, &ids).await.unwrap();

    let shown = db.list_playlists().await.unwrap().remove(0);
    let own = shown.cover_tracks.iter().flatten().count();
    assert!((4..20).contains(&own), "{own}");
    assert_eq!(
        shown.cover_urls[own..],
        ["0.jpg", "1.jpg", "2.jpg", "3.jpg"]
    );
}

#[tokio::test]
async fn playlist_previews_show_the_different_pictures_of_one_album() {
    let db = setup_test_db().await;
    let playlist = db.create_playlist("Mix").await.unwrap();
    // The third song has the picture of the first, which counts once.
    let hashes = [Some("a"), Some("b"), Some("a"), None];
    let (mixed, songs) = common::add_album_with_pictures(&db, "Mixed", &hashes).await;
    let same = [Some("a"), Some("a")];
    let (uniform, others) = common::add_album_with_pictures(&db, "Uniform", &same).await;
    let ids = [songs.clone(), others].concat();
    db.add_tracks_to_playlist(playlist, &ids).await.unwrap();

    let shown = db.list_playlists().await.unwrap().remove(0);
    assert_eq!(shown.cover_album_ids, [mixed, mixed, mixed, uniform]);
    let own: Vec<Option<i64>> = shown
        .cover_tracks
        .iter()
        .map(|cover| cover.as_ref().map(|cover| cover.track_id))
        .collect();
    assert_eq!(own, [Some(songs[0]), Some(songs[1]), None, None]);
    assert_eq!(shown.cover_urls[2..], ["/Mixed.jpg", "/Uniform.jpg"]);
}
