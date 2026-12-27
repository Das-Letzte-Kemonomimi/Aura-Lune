mod common;

use common::{make_dummy_track, setup_test_db};
use storage::{LibraryTrackQuery, RefreshedTags, TrackMetadataUpdate, TrackRecord};

#[tokio::test]
async fn test_artist_album_and_track_crud() {
    let db = setup_test_db().await;

    // 1. Add an album
    let album_id = db
        .upsert_album("Your Name.", "RADWIMPS", Some(2016), None, None)
        .await
        .unwrap();
    assert!(album_id > 0);

    // 2. Add a track
    let mut track = make_dummy_track("/music/sparkle.flac", "Sparkle", "RADWIMPS");
    track.album_artist = Some("RADWIMPS".to_string());
    track.album_id = Some(album_id);
    track.disc_no = Some(1);
    track.track_no = Some(8);
    track.duration_ms = 538000;
    track.sample_rate = 48000;
    track.bit_depth = Some(24);
    track.file_size = 65432100;

    let track_id = db.upsert_track(&track).await.unwrap();
    assert!(track_id > 0);

    // 3. Verify the reads
    let fetched = db.get_track_by_path("/music/sparkle.flac").await.unwrap();
    assert!(fetched.is_some());
    let fetched_track = fetched.unwrap();
    assert_eq!(fetched_track.title, "Sparkle");
    assert_eq!(fetched_track.duration_ms, 538000);
    assert_eq!(fetched_track.sample_rate, 48000);
}

#[tokio::test]
async fn test_track_metadata_update() {
    let db = setup_test_db().await;
    let track = make_dummy_track("/music/test.flac", "Old Title", "Old Artist");
    let track_id = db.upsert_track(&track).await.unwrap();

    db.update_track_metadata(
        track_id,
        &TrackMetadataUpdate {
            title: "Sparkle (Movie Ver.)",
            artist: "RADWIMPS",
            album_artist: Some("RADWIMPS"),
            track_no: Some(8),
            disc_no: Some(1),
            album_title: Some("Your Name."),
            year: Some(2016),
            genre: Some("J-Rock"),
            composer: Some(" Yojiro Noda ; Radwimps "),
        },
    )
    .await
    .unwrap();

    let updated = db.get_track_by_id(track_id).await.unwrap().unwrap();
    assert_eq!(updated.title, "Sparkle (Movie Ver.)");
    assert_eq!(updated.artist, "RADWIMPS");
    assert_eq!(updated.track_no, Some(8));
    assert_eq!(updated.disc_no, Some(1));
    assert_eq!(updated.genre.as_deref(), Some("J-Rock"));
    assert_eq!(updated.year, Some(2016));
    assert_eq!(updated.composer.as_deref(), Some("Yojiro Noda; Radwimps"));
}

#[tokio::test]
async fn test_duplicate_tracks_detection_and_path_update() {
    let db = setup_test_db().await;
    let album_id = db
        .upsert_album("Your Name.", "RADWIMPS", Some(2016), None, None)
        .await
        .unwrap();

    let track1 = TrackRecord {
        id: 0,
        path: "/music/original.mp3".to_string(),
        title: "Sparkle (Movie Ver.)".to_string(),
        artist: "RADWIMPS".to_string(),
        album_artist: Some("RADWIMPS".to_string()),
        album_id: Some(album_id),
        disc_no: Some(1),
        track_no: Some(8),
        duration_ms: 538000,
        format: "MP3".to_string(),
        sample_rate: 44100,
        channels: 2,
        bit_depth: Some(16),
        file_size: 12000000,
        modified_time: 1600000000,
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
    };
    let mut track2 = track1.clone();
    track2.path = "/music/sparkle_copy.mp3".to_string();

    let _t1_id = db.upsert_track(&track1).await.unwrap();
    let dup_id = db.upsert_track(&track2).await.unwrap();

    let duplicates = db.find_duplicate_tracks().await.unwrap();
    assert_eq!(duplicates.len(), 1);
    assert_eq!(duplicates[0].count, 2);
    assert_eq!(duplicates[0].tracks.len(), 2);

    // Path update test (file renamer)
    db.update_track_path(dup_id, "/music/RADWIMPS - Sparkle.mp3")
        .await
        .unwrap();
    let moved_track = db.get_track_by_id(dup_id).await.unwrap().unwrap();
    assert_eq!(moved_track.path, "/music/RADWIMPS - Sparkle.mp3");

    // Duplicate removal test
    db.delete_track(dup_id).await.unwrap();
    let remaining_dups = db.find_duplicate_tracks().await.unwrap();
    assert!(remaining_dups.is_empty());
}

#[tokio::test]
async fn test_album_cover_preservation_on_rescan() {
    let db = setup_test_db().await;

    let album_id = db
        .upsert_album(
            "Verehrt Und Angespien",
            "In Extremo",
            Some(1999),
            Some("/covers/custom_in_extremo.jpg"),
            Some("11111111-1111-1111-1111-111111111111"),
        )
        .await
        .unwrap();

    // Simulate rescanning a file with an embedded cover tag and a different MBID
    let rescan_id = db
        .upsert_album(
            "Verehrt Und Angespien",
            "In Extremo",
            Some(1999),
            Some("/tmp/extracted_tag.jpg"),
            Some("22222222-2222-2222-2222-222222222222"),
        )
        .await
        .unwrap();
    assert_eq!(album_id, rescan_id);

    let album_rec = db
        .list_albums()
        .await
        .unwrap()
        .into_iter()
        .find(|a| a.id == album_id)
        .expect("Album must exist");

    // The user's cover and existing MBID MUST stay untouched!
    assert_eq!(
        album_rec.cover_path.as_deref(),
        Some("/covers/custom_in_extremo.jpg")
    );
    assert_eq!(
        album_rec.release_mbid.as_deref(),
        Some("11111111-1111-1111-1111-111111111111")
    );

    // An album created without an MBID receives it on a later upsert when empty.
    let no_mbid_id = db
        .upsert_album("Kein Blick zurück", "In Extremo", Some(2006), None, None)
        .await
        .unwrap();
    db.upsert_album(
        "Kein Blick zurück",
        "In Extremo",
        Some(2006),
        None,
        Some("33333333-3333-3333-3333-333333333333"),
    )
    .await
    .unwrap();
    let updated = db.get_album_by_id(no_mbid_id).await.unwrap().unwrap();
    assert_eq!(
        updated.release_mbid.as_deref(),
        Some("33333333-3333-3333-3333-333333333333")
    );
}

#[tokio::test]
async fn test_playlist_lifecycle_and_track_ordering() {
    let db = setup_test_db().await;

    let track1 = make_dummy_track("/music/track1.flac", "Track One", "Artist A");
    let mut track2 = track1.clone();
    track2.path = "/music/track2.flac".to_string();
    track2.title = "Track Two".to_string();

    let t1_id = db.upsert_track(&track1).await.unwrap();
    let t2_id = db.upsert_track(&track2).await.unwrap();

    let pl_id = db.create_playlist("Chill Vibes").await.unwrap();
    assert!(pl_id > 0);

    let playlists = db.list_playlists().await.unwrap();
    assert_eq!(playlists.len(), 1);
    assert_eq!(playlists[0].name, "Chill Vibes");
    assert_eq!(playlists[0].track_count, 0);

    db.add_track_to_playlist(pl_id, t1_id).await.unwrap();
    db.add_track_to_playlist(pl_id, t2_id).await.unwrap();

    let pl_tracks = db.get_playlist_tracks(pl_id).await.unwrap();
    assert_eq!(pl_tracks.len(), 2);
    assert_eq!(pl_tracks[0].id, t1_id);
    assert_eq!(pl_tracks[1].id, t2_id);

    db.remove_track_from_playlist(pl_id, 0, t1_id)
        .await
        .unwrap();
    let remaining = db.get_playlist_tracks(pl_id).await.unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].id, t2_id);

    db.delete_playlist(pl_id).await.unwrap();
    let empty_pls = db.list_playlists().await.unwrap();
    assert_eq!(empty_pls.len(), 0);
}

#[tokio::test]
async fn test_first_track_matches_list_order_and_count() {
    let db = setup_test_db().await;
    assert_eq!(db.first_track().await.unwrap(), None);
    assert_eq!(db.count_tracks().await.unwrap(), 0);
    db.upsert_track(&make_dummy_track("/m/b.flac", "B", "Zeta"))
        .await
        .unwrap();
    db.upsert_track(&make_dummy_track("/m/a.flac", "A", "Alpha"))
        .await
        .unwrap();
    let first = db.first_track().await.unwrap().unwrap();
    assert_eq!(first.path, db.list_tracks().await.unwrap()[0].path);
    assert_eq!(first.artist, "Alpha");
    assert_eq!(db.count_tracks().await.unwrap(), 2);
}

#[tokio::test]
async fn test_list_app_settings_returns_all_pairs() {
    let db = setup_test_db().await;
    db.set_app_setting("seek_fade_enabled", "true")
        .await
        .unwrap();
    db.set_app_setting("crossfade_duration", "3000")
        .await
        .unwrap();
    let all = db.list_app_settings().await.unwrap();
    assert_eq!(
        all.get("seek_fade_enabled").map(String::as_str),
        Some("true")
    );
    assert_eq!(
        all.get("crossfade_duration").map(String::as_str),
        Some("3000")
    );
}

#[tokio::test]
async fn test_save_scanned_track_atomic_and_prunes_empty_albums() {
    let db = setup_test_db().await;
    let track1 = make_dummy_track("/music/ef/01.flac", "Track 1", "TENMON");
    let t1_id = db
        .save_scanned_track(&track1, "ef Soundtrack", "TENMON", Some(2008), None, None)
        .await
        .unwrap();
    assert!(t1_id > 0);
    assert_eq!(db.list_albums().await.unwrap().len(), 1);

    // Deleting the album's only track prunes the orphaned album.
    db.delete_track(t1_id).await.unwrap();
    assert!(db.list_albums().await.unwrap().is_empty());

    // Same for the batch delete that rescans use for stale tracks.
    let track2 = make_dummy_track("/music/ef/02.flac", "Track 2", "TENMON");
    db.save_scanned_track(&track2, "ef Soundtrack", "TENMON", Some(2008), None, None)
        .await
        .unwrap();
    let stale: Vec<(i64, Option<i64>)> = db
        .tracks_under("/music/ef")
        .await
        .unwrap()
        .into_iter()
        .map(|(id, _, album_id)| (id, album_id))
        .collect();
    let removed = db.delete_tracks_by_ids(&stale).await.unwrap();
    assert_eq!(removed, 1);
    assert!(db.list_albums().await.unwrap().is_empty());
}

#[tokio::test]
async fn test_background_cover_context_and_cooldowns() {
    let db = setup_test_db().await;
    let t1 = make_dummy_track(
        "/music/ef/01.flac",
        "Two, Only Two.",
        "TENMON & Eiichiro Yanagi",
    );
    let t2 = make_dummy_track(
        "/music/ef/02.flac",
        "eternal feather",
        "TENMON & Eiichiro Yanagi",
    );
    db.save_scanned_track(
        &t1,
        "ef - espressivo",
        "TENMON & Eiichiro Yanagi",
        Some(2008),
        None,
        None,
    )
    .await
    .unwrap();
    db.save_scanned_track(
        &t2,
        "ef - espressivo",
        "TENMON & Eiichiro Yanagi",
        Some(2008),
        None,
        None,
    )
    .await
    .unwrap();

    assert_eq!(
        db.count_albums_needing_background_cover(1000, 1000)
            .await
            .unwrap(),
        1
    );
    let pending = db
        .list_albums_needing_background_cover(1000, 1000, 10)
        .await
        .unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].track_count, 2);
    assert_eq!(
        pending[0].sample_tracks,
        vec!["Two, Only Two.".to_string(), "eternal feather".to_string()]
    );
    let album_id = pending[0].album.id;

    // Recording a recent `not_found` keeps the album out of the automatic pending list until cooldown passes,
    // while `include_recent_attempts = true` still returns it for manual user syncs.
    db.record_cover_lookup_attempt(album_id, "not_found", 1200, None)
        .await
        .unwrap();
    assert_eq!(
        db.count_albums_needing_background_cover(1100, 1100)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        db.list_album_ids_needing_background_cover(true, 1100, 1100)
            .await
            .unwrap(),
        vec![album_id]
    );
    assert!(
        db.list_album_ids_needing_background_cover(false, 1100, 1100)
            .await
            .unwrap()
            .is_empty()
    );
    assert!(
        db.list_albums_needing_background_cover(1100, 1100, 10)
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        db.list_albums_needing_background_cover(1200, 1100, 10)
            .await
            .unwrap()
            .len(),
        1
    );

    // Setting cover_path via `update_album_cover_if_missing` succeeds once, then refuses overwrite.
    assert!(
        db.update_album_cover_if_missing(album_id, "/cache/covers/a1.jpg", Some("mbid-1"))
            .await
            .unwrap()
    );
    assert!(
        !db.update_album_cover_if_missing(album_id, "/cache/covers/a2.jpg", None)
            .await
            .unwrap()
    );
    let updated = db.get_album_by_id(album_id).await.unwrap().unwrap();
    assert_eq!(updated.cover_path.as_deref(), Some("/cache/covers/a1.jpg"));
    assert_eq!(updated.release_mbid.as_deref(), Some("mbid-1"));
}

const OST_TITLE: &str = "ef - a tale of melodies. ORIGINAL SOUNDTRACK 2 -felice-";
const OST_MBID: &str = "a12cd2ef-4689-4520-92ed-48181765d453";

async fn save_ost_track(
    db: &storage::Database,
    path: &str,
    title: &str,
    artist: &str,
    track_no: i64,
    mbid: Option<&str>,
) -> i64 {
    let mut track = make_dummy_track(path, title, artist);
    track.track_no = Some(track_no);
    let track_id = db
        .save_scanned_track(&track, OST_TITLE, artist, Some(2009), None, mbid)
        .await
        .unwrap();
    db.get_track_by_id(track_id)
        .await
        .unwrap()
        .unwrap()
        .album_id
        .unwrap()
}

#[tokio::test]
async fn test_cover_context_folds_in_split_sibling_albums() {
    let db = setup_test_db().await;
    // One release, no ALBUMARTIST tag: the scanner makes one album per track artist.
    save_ost_track(
        &db,
        "/music/ef2/01.flac",
        "Selfish proposal",
        "TENMON",
        1,
        Some(OST_MBID),
    )
    .await;
    save_ost_track(&db, "/music/ef2/03.flac", "Lights", "TENMON", 3, None).await;
    let elisa = save_ost_track(
        &db,
        "/music/ef2/02.flac",
        "ebullient future (Piano Ver.)",
        "ELISA",
        2,
        None,
    )
    .await;

    let ctx = db.get_album_cover_context(elisa).await.unwrap().unwrap();
    assert_eq!(ctx.album.album_artist, "ELISA");
    assert_eq!(ctx.track_count, 3, "the whole release, not just own track");
    assert_eq!(
        ctx.sample_tracks,
        vec![
            "ebullient future (Piano Ver.)".to_string(),
            "Selfish proposal".to_string(),
            "Lights".to_string()
        ],
        "own tracks first, then the siblings'"
    );
    assert_eq!(ctx.release_mbid.as_deref(), Some(OST_MBID));
    assert!(
        ctx.album.release_mbid.is_none(),
        "the record itself is untouched"
    );
}

#[tokio::test]
async fn test_cover_context_keeps_homonyms_in_other_folders_apart() {
    let db = setup_test_db().await;
    let mut a = make_dummy_track("/music/band-a/01.flac", "Song A", "Band A");
    a.track_no = Some(1);
    let mut b = make_dummy_track("/music/band-b/01.flac", "Song B", "Band B");
    b.track_no = Some(1);
    db.save_scanned_track(
        &a,
        "Greatest Hits",
        "Band A",
        Some(2009),
        None,
        Some("mbid-a"),
    )
    .await
    .unwrap();
    let b_id = db
        .save_scanned_track(&b, "Greatest Hits", "Band B", Some(2009), None, None)
        .await
        .unwrap();
    let album_b = db
        .get_track_by_id(b_id)
        .await
        .unwrap()
        .unwrap()
        .album_id
        .unwrap();

    let ctx = db.get_album_cover_context(album_b).await.unwrap().unwrap();
    assert_eq!(ctx.track_count, 1);
    assert_eq!(ctx.sample_tracks, vec!["Song B".to_string()]);
    assert_eq!(
        ctx.release_mbid, None,
        "another folder's MBID must not leak in"
    );
}

#[tokio::test]
async fn test_cover_context_prefers_own_mbid_over_sibling_mbid() {
    let db = setup_test_db().await;
    save_ost_track(
        &db,
        "/music/ef2/01.flac",
        "Selfish proposal",
        "TENMON",
        1,
        Some(OST_MBID),
    )
    .await;
    let own = save_ost_track(
        &db,
        "/music/ef2/02.flac",
        "Piano",
        "ELISA",
        2,
        Some("own-mbid"),
    )
    .await;

    let ctx = db.get_album_cover_context(own).await.unwrap().unwrap();
    assert_eq!(ctx.release_mbid.as_deref(), Some("own-mbid"));
}

#[tokio::test]
async fn cover_context_recognises_split_albums_in_windows_folders() {
    let db = setup_test_db().await;
    let mut albums = Vec::new();
    for (artist, path) in [
        ("Sawano", r"C:\Music\OST\01.flac"),
        ("Aimer", r"C:\Music\OST\02.flac"),
        ("Someone", r"C:\Music\Other\01.flac"),
    ] {
        let album = db
            .upsert_album("OST", artist, None, None, None)
            .await
            .unwrap();
        let mut track = make_dummy_track(path, &format!("By {artist}"), artist);
        track.album_id = Some(album);
        db.upsert_track(&track).await.unwrap();
        albums.push(album);
    }

    let context = db
        .get_album_cover_context(albums[0])
        .await
        .unwrap()
        .unwrap();
    assert_eq!(context.track_count, 2);
    assert_eq!(context.sample_tracks, ["By Sawano", "By Aimer"]);

    // Many albums at once give the same contexts as one at a time.
    let all = db
        .list_albums_needing_background_cover(0, 0, 10)
        .await
        .unwrap();
    assert_eq!(all.len(), 3);
    for context in all {
        let alone = db.get_album_cover_context(context.album.id).await.unwrap();
        let alone = alone.unwrap();
        assert_eq!(context.track_count, alone.track_count);
        assert_eq!(context.sample_tracks, alone.sample_tracks);
    }
}

#[tokio::test]
async fn re_read_tags_are_saved_in_one_batch() {
    let db = setup_test_db().await;
    let mut first = make_dummy_track("/m/1.flac", "One", "A");
    first.genre = Some("Old".into());
    first.tag_version = Some(9);
    let first = db
        .save_scanned_track(&first, "Dated", "A", Some(1999), None, None)
        .await
        .unwrap();
    let mut second = make_dummy_track("/m/2.flac", "Two", "A");
    second.tag_version = Some(1);
    let second = db
        .save_scanned_track(&second, "Undated", "A", None, None, None)
        .await
        .unwrap();

    let updated = db
        .update_track_tags_batch(&[
            RefreshedTags {
                track_id: first,
                genre: None,
                year: Some(2001),
                composer: Some("Yojiro \"Noda\"; Żółć".into()),
                cover_hash: Some("abc".into()),
                tag_version: 3,
            },
            RefreshedTags {
                track_id: second,
                genre: Some("J-Rock".into()),
                year: Some(2016),
                composer: None,
                cover_hash: None,
                tag_version: 3,
            },
            RefreshedTags {
                track_id: 9_999,
                genre: Some("Nobody".into()),
                ..Default::default()
            },
        ])
        .await
        .unwrap();
    assert_eq!(updated, 2, "an unknown track is not counted");

    let first_track = db.get_track_by_id(first).await.unwrap().unwrap();
    assert_eq!(first_track.genre, None);
    assert_eq!(first_track.year, Some(2001));
    assert_eq!(
        first_track.composer.as_deref(),
        Some("Yojiro \"Noda\"; Żółć")
    );
    assert_eq!(first_track.cover_hash.as_deref(), Some("abc"));
    assert_eq!(first_track.tag_version, Some(9), "never goes down");
    let second_track = db.get_track_by_id(second).await.unwrap().unwrap();
    assert_eq!(second_track.genre.as_deref(), Some("J-Rock"));
    assert_eq!(second_track.year, Some(2016));
    assert_eq!(second_track.composer, None);
    assert_eq!(second_track.tag_version, Some(3));

    // Only an album without a year takes one from its tracks.
    for (track, year) in [(&first_track, 1999), (&second_track, 2016)] {
        let album = db.get_album_by_id(track.album_id.unwrap()).await.unwrap();
        assert_eq!(album.unwrap().year, Some(year));
    }

    let found = db
        .query_library_tracks(&LibraryTrackQuery {
            search: Some("yojiro".to_string()),
            page: 1,
            page_size: 50,
            ..Default::default()
        })
        .await
        .unwrap();
    let found: Vec<i64> = found.tracks.iter().map(|track| track.id).collect();
    assert_eq!(found, [first], "the new composer is searchable");

    assert_eq!(db.update_track_tags_batch(&[]).await.unwrap(), 0);
}

#[tokio::test]
async fn found_covers_are_saved_and_end_the_cooldown() {
    let db = setup_test_db().await;
    let mut ids = Vec::new();
    for title in ["One", "Two", "Three"] {
        let id = db.upsert_album(title, "A", None, None, None).await.unwrap();
        db.record_cover_lookup_attempt(id, "not_found", 1_000, None)
            .await
            .unwrap();
        ids.push(id);
    }

    db.update_album_covers(&[
        (ids[0], "/covers/it's one.jpg".to_string()),
        (ids[1], "/covers/two.jpg".to_string()),
        (9_999, "/covers/unknown.jpg".to_string()),
    ])
    .await
    .unwrap();
    db.update_album_covers(&[]).await.unwrap();

    let covers: Vec<(i64, Option<String>)> =
        sqlx::query_as("SELECT id, cover_path FROM albums ORDER BY id;")
            .fetch_all(db.pool())
            .await
            .unwrap();
    assert_eq!(
        covers,
        [
            (ids[0], Some("/covers/it's one.jpg".to_string())),
            (ids[1], Some("/covers/two.jpg".to_string())),
            (ids[2], None),
        ]
    );
    let waiting: Vec<i64> = sqlx::query_scalar("SELECT album_id FROM cover_lookup_attempts;")
        .fetch_all(db.pool())
        .await
        .unwrap();
    assert_eq!(waiting, [ids[2]]);
}

#[tokio::test]
async fn deleting_tracks_prunes_only_the_albums_left_empty() {
    let db = setup_test_db().await;
    let mut entries = Vec::new();
    for (path, album) in [
        ("1", "Gone"),
        ("2", "Gone too"),
        ("3", "Kept"),
        ("4", "Kept"),
    ] {
        let track = make_dummy_track(&format!("/m/{path}.flac"), path, "A");
        let id = db
            .save_scanned_track(&track, album, "A", None, None, None)
            .await
            .unwrap();
        let saved = db.get_track_by_id(id).await.unwrap().unwrap();
        entries.push((id, saved.album_id));
    }

    assert_eq!(db.delete_tracks_by_ids(&entries[..3]).await.unwrap(), 3);
    let albums = db.list_albums().await.unwrap();
    let titles: Vec<&str> = albums.iter().map(|album| album.title.as_str()).collect();
    assert_eq!(titles, ["Kept"]);
}

#[tokio::test]
async fn a_percent_escape_in_a_file_name_is_part_of_the_name() {
    let db = setup_test_db().await;
    let escaped = make_dummy_track("/music/My%20Song.mp3", "Escaped", "A");
    let spaced = make_dummy_track("/music/My Song.mp3", "Spaced", "A");
    let spaced_id = db.upsert_track(&spaced).await.unwrap();
    let escaped_id = db.upsert_track(&escaped).await.unwrap();

    for (query, expected) in [
        ("/music/My%20Song.mp3", escaped_id),
        ("/music/My Song.mp3", spaced_id),
        ("file:///music/My%20Song.mp3", spaced_id),
        ("file:///music/My%2520Song.mp3", escaped_id),
    ] {
        let found = db.find_track_by_path_or_uri(query).await.unwrap();
        assert_eq!(found.map(|t| t.id), Some(expected), "{query}");
    }
}

#[tokio::test]
async fn a_song_whose_album_is_cleared_leaves_the_album() {
    let db = setup_test_db().await;
    let track = make_dummy_track("/music/test.flac", "Song", "Artist");
    let id = db.upsert_track(&track).await.unwrap();
    let mut edit = TrackMetadataUpdate {
        title: "Song",
        artist: "Artist",
        album_artist: None,
        track_no: None,
        disc_no: None,
        album_title: Some("Album"),
        year: None,
        genre: None,
        composer: None,
    };
    db.update_track_metadata(id, &edit).await.unwrap();
    edit.album_title = None;
    db.update_track_metadata(id, &edit).await.unwrap();

    let albums: Vec<String> = sqlx::query_scalar("SELECT title FROM albums;")
        .fetch_all(db.pool())
        .await
        .unwrap();
    assert_eq!(albums, [domain::album_grouping::UNKNOWN_ALBUM]);
}
