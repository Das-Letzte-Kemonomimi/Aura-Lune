mod common;

use common::{add, make_dummy_track, setup_test_db};
use storage::{
    Database, NewTrackChords, PlayEventUpsert, TrackMerge, TrackMetadataUpdate, TrackRecord,
};

fn event(key: &str, track_id: i64, started_at: i64) -> PlayEventUpsert {
    PlayEventUpsert {
        play_key: key.to_string(),
        track_id,
        started_at,
        ended_at: Some(started_at + 200),
        utc_offset_min: 0,
        listened_ms: 200_000,
        track_duration_ms: 200_000,
        end_position_ms: Some(200_000),
        end_reason: Some("completed".into()),
        counted: true,
        seek_count: 0,
        pause_count: 0,
        shuffle: false,
        loop_mode: None,
        dsp_engine: None,
        tempo_ratio: None,
        pitch_semitones: None,
        eq_enabled: false,
        stems_active: false,
    }
}

async fn save(db: &Database, track: &TrackRecord, album: &str, album_artist: &str) -> i64 {
    db.save_scanned_track(track, album, album_artist, Some(2010), None, None)
        .await
        .unwrap()
}

async fn album_rows(db: &Database) -> Vec<(String, String, i64)> {
    sqlx::query_as(
        "SELECT a.title, a.album_artist, COUNT(t.id) FROM albums a
         LEFT JOIN tracks t ON t.album_id = a.id GROUP BY a.id ORDER BY a.title, a.album_artist;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap()
}

#[tokio::test]
async fn test_merge_tracks_moves_plays_playlists_bookmarks_and_adds_alias() {
    let db = setup_test_db().await;
    let keeper = save(
        &db,
        &make_dummy_track("/m/a/song.flac", "Song", "A"),
        "Al",
        "A",
    )
    .await;
    let dup = save(
        &db,
        &make_dummy_track("/m/b/song.flac", "Song", "A"),
        "Best",
        "A",
    )
    .await;
    db.upsert_play_event(&event("k1", keeper, 1_000))
        .await
        .unwrap();
    db.upsert_play_event(&event("d1", dup, 2_000))
        .await
        .unwrap();
    db.upsert_play_event(&event("d2", dup, 3_000))
        .await
        .unwrap();
    db.set_track_rating(dup, 4).await.unwrap();
    db.toggle_favorite(dup).await.unwrap();
    let playlist = db.create_playlist("Mix").await.unwrap();
    db.add_track_to_playlist(playlist, dup).await.unwrap();
    db.add_track_bookmark(dup, "chorus", 60_000).await.unwrap();
    db.save_bookmark(dup, 42_000).await.unwrap();

    let outcome = db
        .merge_tracks(keeper, &[dup], &["/m/b/song.flac".to_string()])
        .await
        .unwrap();
    assert_eq!((outcome.merged, outcome.aliases_added), (1, 1));

    assert!(db.get_track_by_id(dup).await.unwrap().is_none());
    let kept = db.get_track_by_id(keeper).await.unwrap().unwrap();
    assert_eq!(kept.play_count, Some(3));
    assert_eq!(kept.total_play_time_ms, Some(600_000));
    assert!(kept.last_played_at.is_some());
    assert_eq!(kept.rating, Some(4));
    assert_eq!(kept.is_favorite, Some(true));
    let events: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM play_events WHERE track_id = ?1;")
        .bind(keeper)
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(events, 3);
    let playlist_tracks = db.get_playlist_tracks(playlist).await.unwrap();
    assert_eq!(playlist_tracks.len(), 1);
    assert_eq!(playlist_tracks[0].id, keeper);
    assert_eq!(db.get_track_bookmarks(keeper).await.unwrap().len(), 1);
    assert_eq!(db.get_bookmark(keeper).await.unwrap(), Some(42_000));

    // The "Best" album lost its only track and is pruned.
    assert_eq!(album_rows(&db).await, vec![("Al".into(), "A".into(), 1)]);

    // The merged copy resolves to the keeper.
    assert!(
        db.track_alias_paths()
            .await
            .unwrap()
            .contains("/m/b/song.flac")
    );
    let via_alias = db
        .find_track_by_path_or_uri("file:///m/b/song.flac")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(via_alias.id, keeper);
    let bulk = db
        .find_track_ids_by_paths_or_uris(&["/m/b/song.flac".into(), "/m/a/song.flac".into()])
        .await
        .unwrap();
    assert_eq!(bulk.get("/m/b/song.flac"), Some(&keeper));
    assert_eq!(bulk.get("/m/a/song.flac"), Some(&keeper));
}

#[tokio::test]
async fn test_promote_alias_moves_track_to_surviving_copy() {
    let db = setup_test_db().await;
    let keeper = save(&db, &make_dummy_track("/m/a/x.flac", "X", "A"), "Al", "A").await;
    let dup = save(&db, &make_dummy_track("/m/b/x.flac", "X", "A"), "Al", "A").await;
    db.merge_tracks(keeper, &[dup], &["/m/b/x.flac".into()])
        .await
        .unwrap();
    db.promote_aliases(&[(keeper, "/m/b/x.flac".to_string())])
        .await
        .unwrap();
    let kept = db.get_track_by_id(keeper).await.unwrap().unwrap();
    assert_eq!(kept.path, "/m/b/x.flac");
    assert!(db.track_alias_paths().await.unwrap().is_empty());
}

#[tokio::test]
async fn respelled_paths_keep_their_tracks_and_copies() {
    let db = setup_test_db().await;
    let keeper = save(&db, &make_dummy_track("/m/A/x.flac", "X", "A"), "Al", "A").await;
    let dup = save(&db, &make_dummy_track("/m/B/x.flac", "X", "A"), "Al", "A").await;
    db.merge_tracks(keeper, &[dup], &["/m/B/x.flac".into()])
        .await
        .unwrap();

    db.respell_paths(&[
        ("/m/A/x.flac", "/m/a/x.flac"),
        ("/m/B/x.flac", "/m/b/x.flac"),
    ])
    .await
    .unwrap();

    let kept = db.get_track_by_id(keeper).await.unwrap().unwrap();
    assert_eq!(kept.path, "/m/a/x.flac");
    assert_eq!(
        db.list_track_aliases().await.unwrap(),
        [("/m/b/x.flac".to_string(), keeper)]
    );
}

/// The real "-felice-" OST: no ALBUMARTIST, one folder, 27/4/2/1 tracks per singer.
#[tokio::test]
async fn test_reconcile_albums_merges_felice_into_majority_artist() {
    let db = setup_test_db().await;
    let title = "ef - a tale of melodies. ORIGINAL SOUNDTRACK 2 -felice-";
    let dir = "/m/ef/felice";
    let singers = [
        ("TENMON & Eiichiro Yanagi", 27),
        ("ELISA", 4),
        ("Mizuki Hayama (cv: Mai Goto)", 2),
        ("Yuko Amamiya (cv: Yumiko Nakajima)", 1),
    ];
    let mut n = 0;
    for (artist, count) in singers {
        for _ in 0..count {
            n += 1;
            let track = make_dummy_track(&format!("{dir}/{n:02}.flac"), &format!("T{n}"), artist);
            save(&db, &track, title, artist).await;
        }
    }
    // Only the ELISA album row had a cover.
    sqlx::query(
        "UPDATE albums SET cover_path = '/covers/felice.jpg' WHERE album_artist = 'ELISA';",
    )
    .execute(db.pool())
    .await
    .unwrap();
    assert_eq!(album_rows(&db).await.len(), 4);

    let changed = db.reconcile_library().await.unwrap();
    assert_eq!(changed.albums_regrouped, 1);
    let albums = db.list_albums().await.unwrap();
    assert_eq!(albums.len(), 1);
    assert_eq!(albums[0].album_artist, "TENMON & Eiichiro Yanagi");
    assert_eq!(albums[0].cover_path.as_deref(), Some("/covers/felice.jpg"));
    assert_eq!(album_rows(&db).await[0].2, 34);

    // A second run changes nothing.
    assert_eq!(db.reconcile_library().await.unwrap().albums_regrouped, 0);
}

#[tokio::test]
async fn test_reconcile_albums_joins_two_folders_and_keeps_explicit_tags() {
    let db = setup_test_db().await;
    save(
        &db,
        &make_dummy_track("/m/x/CD1/1.flac", "1", "Solo"),
        "Same",
        "Solo",
    )
    .await;
    save(
        &db,
        &make_dummy_track("/m/x/CD2/2.flac", "2", "Solo"),
        "Same",
        "Solo",
    )
    .await;
    save(
        &db,
        &make_dummy_track("/m/y/3.flac", "3", "Solo"),
        "same ",
        "Solo",
    )
    .await;
    // Mixed artists with an explicit ALBUMARTIST tag: the tag wins.
    let mut a = make_dummy_track("/m/c/1.flac", "c1", "Guest A");
    a.album_artist_tag = Some("Composer".into());
    let mut b = make_dummy_track("/m/c/2.flac", "c2", "Guest B");
    b.album_artist_tag = Some("Composer".into());
    save(&db, &a, "Tagged", "Composer").await;
    save(&db, &b, "Tagged", "Composer").await;
    // No majority: Various Artists.
    save(
        &db,
        &make_dummy_track("/m/v/1.flac", "v1", "P"),
        "Split",
        "P",
    )
    .await;
    save(
        &db,
        &make_dummy_track("/m/v/2.flac", "v2", "Q"),
        "Split",
        "Q",
    )
    .await;

    db.reconcile_library().await.unwrap();
    assert_eq!(
        album_rows(&db).await,
        vec![
            ("Same".into(), "Solo".into(), 3),
            ("Split".into(), "Various Artists".into(), 2),
            ("Tagged".into(), "Composer".into(), 2),
        ]
    );
}

#[tokio::test]
async fn test_reconcile_artists_unifies_real_library_variants() {
    let db = setup_test_db().await;
    let raw = [
        "Tenmon & Eiichirou Yanagi",
        "TENMON & Eiichiro Yanagi",
        "TENMON & Eiichiro Yanagi",
        "Shindou Chihiro (cv: Yanase Natsumi)",
        "Chihiro Shindou (cv: Natsumi Yanase)",
        "Yuko Amamiya \"cv. Yumiko Nakajima\"",
        "Yuko Amamiya (cv: Yumiko Nakajima)",
        "Miyako & Kei & Chihiro \"cv. Hiroko T. & Junko O. & Natsumi Y.\"",
    ];
    let mut ids = Vec::new();
    for (i, artist) in raw.iter().enumerate() {
        let track = make_dummy_track(&format!("/m/{i}.flac"), &format!("T{i}"), artist);
        ids.push(save(&db, &track, "Al", artist).await);
    }

    let merged = db.reconcile_library().await.unwrap();
    assert_eq!(
        merged.artists_merged, 3,
        "Tenmon, Shindou Chihiro and Yanase Natsumi spellings"
    );

    let index = db.artist_index().await.unwrap();
    let names: Vec<&str> = index.iter().map(|a| a.name.as_str()).collect();
    assert_eq!(
        names,
        vec![
            "Chihiro",
            "Chihiro Shindou",
            "Hiroko T.",
            "Junko O.",
            "Kei",
            "Miyako",
            "Natsumi Y.",
            "Natsumi Yanase",
            "TENMON & Eiichiro Yanagi",
            "Yuko Amamiya",
            "Yumiko Nakajima",
        ]
    );
    let tenmon = index.iter().find(|a| a.name.starts_with("TENMON")).unwrap();
    assert_eq!(tenmon.primary_track_ids, ids[0..3].to_vec());
    let yanase = index.iter().find(|a| a.name == "Natsumi Yanase").unwrap();
    assert!(yanase.primary_track_ids.is_empty());
    assert_eq!(yanase.other_track_ids, ids[3..5].to_vec());

    // Only credited artists have a row; a rerun is stable.
    let artists = db.list_artists().await.unwrap();
    assert_eq!(artists.len(), index.len());
    assert_eq!(db.reconcile_library().await.unwrap().artists_merged, 3);
    assert_eq!(db.artist_index().await.unwrap(), index);
}

#[tokio::test]
async fn test_backup_into_writes_a_database_copy() {
    let stamp = format!(
        "{}_{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let source = std::env::temp_dir().join(format!("auralune_backup_src_{stamp}.db"));
    let dest = std::env::temp_dir().join(format!("auralune_backup's_test_{stamp}.db"));
    let db = Database::open(&source).await.unwrap();
    db.upsert_track(&make_dummy_track("/m/b.flac", "B", "A"))
        .await
        .unwrap();
    db.library_backup_into(&dest).await.unwrap();
    let copy = Database::open(&dest).await.unwrap();
    assert_eq!(copy.count_tracks().await.unwrap(), 1);
    drop(copy);
    drop(db);
    for path in [&source, &dest] {
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", path.display()));
        }
    }
}

#[tokio::test]
async fn test_tag_edit_album_artist_survives_regrouping() {
    let db = setup_test_db().await;
    let mut ids = Vec::new();
    for (n, artist) in ["A", "B", "C"].iter().enumerate() {
        let track = make_dummy_track(&format!("/m/Mix/{n}.flac"), &format!("T{n}"), artist);
        ids.push(save(&db, &track, "Mix", artist).await);
    }
    db.reconcile_library().await.unwrap();
    assert_eq!(
        album_rows(&db).await,
        vec![("Mix".into(), "Various Artists".into(), 3)]
    );

    for (n, id) in ids.iter().enumerate() {
        db.update_track_metadata(
            *id,
            &TrackMetadataUpdate {
                title: &format!("T{n}"),
                artist: "A",
                album_artist: Some("DJ Curator"),
                album_title: Some("Mix"),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    }
    db.reconcile_library().await.unwrap();
    assert_eq!(
        album_rows(&db).await,
        vec![("Mix".into(), "DJ Curator".into(), 3)]
    );
}

/// Real-data check on a **copy** of a user database:
/// `AURALUNE_TEST_DB=/path/to/copy.db cargo test -p storage --test library_maintenance_test \
///  real_db_reconcile_smoke -- --ignored --nocapture`
#[tokio::test]
#[ignore = "needs AURALUNE_TEST_DB pointing at a copy of a real library database"]
async fn real_db_reconcile_smoke() {
    let Ok(path) = std::env::var("AURALUNE_TEST_DB") else {
        eprintln!("AURALUNE_TEST_DB is not set; skipping");
        return;
    };
    assert!(
        !path.contains("com.auralune.player/auralune_library.db"),
        "refusing to touch the live library database; pass a copy"
    );
    let db = Database::open(&path).await.unwrap();
    let before = (
        db.count_tracks().await.unwrap(),
        db.count_albums().await.unwrap(),
    );
    let summary = db.reconcile_library().await.unwrap();
    let after = (
        db.count_tracks().await.unwrap(),
        db.count_albums().await.unwrap(),
    );
    println!("tracks/albums before: {before:?}, after: {after:?}");
    println!("{summary:?}");

    let rows: Vec<(String, String, i64)> = sqlx::query_as(
        "SELECT a.title, a.album_artist, COUNT(t.id) FROM albums a JOIN tracks t ON t.album_id = a.id
         WHERE a.title LIKE 'ef - %' GROUP BY a.id ORDER BY a.title;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    for (title, artist, n) in &rows {
        println!("album: {title} | {artist} | {n} tracks");
    }
    let index = db.artist_index().await.unwrap();
    for a in &index {
        println!(
            "artist: {} (primary {}, other {})",
            a.name,
            a.primary_track_ids.len(),
            a.other_track_ids.len()
        );
    }

    let felice: Vec<_> = rows.iter().filter(|r| r.0.contains("-felice-")).collect();
    assert_eq!(felice.len(), 1, "{felice:?}");
    assert_eq!(felice[0].1, "TENMON & Eiichiro Yanagi");
    assert!(
        index.iter().all(|a| !a.name.contains("cv")),
        "no `X (cv: Y)` artist names"
    );
}

#[tokio::test]
async fn test_merge_tracks_keeps_cached_credits_and_sound_analysis() {
    let db = setup_test_db().await;
    let keeper = save(
        &db,
        &make_dummy_track("/m/new/song.flac", "Song", "A"),
        "Al",
        "A",
    )
    .await;
    let dup = save(
        &db,
        &make_dummy_track("/m/old/song.flac", "Song", "A"),
        "Al",
        "A",
    )
    .await;
    let credits = domain::credits::SongCredits {
        recording_id: Some("rec".into()),
        is_cover: true,
        people: Vec::new(),
        connections: Vec::new(),
    };
    db.save_track_credits(dup, "Song", "A", &credits, 1_000)
        .await
        .unwrap();
    let pending = db.pending_embeddings("model", 0, 10).await.unwrap();
    let analysed = pending.iter().find(|p| p.id == dup).unwrap();
    db.save_embedding(analysed, "model", Some(&[0.5, 0.5]))
        .await
        .unwrap();

    db.merge_tracks(keeper, &[dup], &[]).await.unwrap();

    let moved = db.track_credits(keeper, "Song", "A").await.unwrap();
    assert_eq!(moved.map(|(c, _)| c.recording_id), Some(Some("rec".into())));
    assert_eq!(
        db.embeddings_of("model", &[dup, keeper]).await.unwrap(),
        [(keeper, vec![0.5, 0.5])]
    );
}

async fn rows_changed(db: &Database) -> i64 {
    sqlx::query_scalar("SELECT total_changes();")
        .fetch_one(db.pool())
        .await
        .unwrap()
}

async fn credits(db: &Database) -> Vec<(i64, String, String, i64)> {
    sqlx::query_as(
        "SELECT ta.track_id, ar.name, ta.role, ta.position FROM track_artists ta
         JOIN artists ar ON ar.id = ta.artist_id ORDER BY ta.track_id, ta.position;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap()
}

#[tokio::test]
async fn reconciling_artists_writes_only_what_changed() {
    let db = setup_test_db().await;
    let mut ids = Vec::new();
    for (name, artist) in [("a", "Aimer feat. EGOIST"), ("b", "Aimer"), ("c", "Cher")] {
        let track = make_dummy_track(&format!("/m/{name}.flac"), name, artist);
        ids.push(db.upsert_track(&track).await.unwrap());
    }
    db.reconcile_library().await.unwrap();
    let settled = credits(&db).await;
    assert_eq!(settled.len(), 4);

    let before = rows_changed(&db).await;
    db.reconcile_library().await.unwrap();
    assert_eq!(
        rows_changed(&db).await,
        before,
        "nothing was left to change"
    );

    // Another artist on one track: its credits change and the artist without tracks goes.
    sqlx::query("UPDATE tracks SET artist = 'Dio' WHERE id = ?1;")
        .bind(ids[2])
        .execute(db.pool())
        .await
        .unwrap();
    db.reconcile_library().await.unwrap();
    let after = credits(&db).await;
    assert_eq!(after[..3], settled[..3]);
    assert_eq!(
        after[3],
        (ids[2], "Dio".to_string(), "primary".to_string(), 0)
    );
    let artists: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM artists;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(artists, 3);

    // Credits lost by other means are put back.
    sqlx::query("DELETE FROM track_artists WHERE track_id = ?1;")
        .bind(ids[1])
        .execute(db.pool())
        .await
        .unwrap();
    db.reconcile_library().await.unwrap();
    assert_eq!(credits(&db).await, after);
}

#[tokio::test]
async fn a_batch_of_merges_is_saved_as_a_whole_or_not_at_all() {
    let db = setup_test_db().await;
    let mut ids = Vec::new();
    for n in 0..4 {
        let track = make_dummy_track(&format!("/m/{n}.flac"), "Song", "A");
        ids.push(save(&db, &track, "Al", "A").await);
    }
    let merge = |keeper_id: i64, dup: i64| TrackMerge {
        keeper_id,
        dup_ids: vec![dup],
        alias_paths: vec![format!("/m/alias-{dup}.flac")],
    };
    // An alias of a track that does not exist breaks the second merge.
    let broken = [merge(ids[0], ids[1]), merge(9_999, ids[3])];
    assert!(db.merge_tracks_batch(&broken).await.is_err());
    assert_eq!(db.count_tracks().await.unwrap(), 4);

    let outcome = db
        .merge_tracks_batch(&[merge(ids[0], ids[1]), merge(ids[2], ids[3])])
        .await
        .unwrap();
    assert_eq!((outcome.merged, outcome.aliases_added), (2, 2));
    assert_eq!(db.count_tracks().await.unwrap(), 2);
}

async fn save_chords(db: &Database, track_id: i64, file_hash: &str) {
    db.save_track_chords(&NewTrackChords {
        track_id,
        file_hash,
        analyzer_version: "1",
        beat_grid_json: "{}",
        chords_json: "[]",
        bpm: Some(120.0),
        musical_key: None,
        camelot: None,
    })
    .await
    .unwrap();
}

/// `(track id, file hash)` of every cached chord analysis.
async fn chord_rows(db: &Database) -> Vec<(i64, String)> {
    sqlx::query_as("SELECT track_id, file_hash FROM track_chords ORDER BY id;")
        .fetch_all(db.pool())
        .await
        .unwrap()
}

/// A song and `copies` other files of it.
async fn song_with_copies(db: &Database, copies: usize) -> (i64, Vec<i64>) {
    let keeper = add(db, "/m/song.flac", "Song", "A").await;
    let mut dups = Vec::new();
    for n in 0..copies {
        dups.push(add(db, &format!("/m/copy{n}.flac"), "Song", "A").await);
    }
    (keeper, dups)
}

#[tokio::test]
async fn merging_several_copies_keeps_one_cached_analysis() {
    let db = setup_test_db().await;
    let (keeper, dups) = song_with_copies(&db, 8).await;
    // Neither the first nor the last copy is the one analysed last.
    let latest = dups[3];
    for dup in dups.iter().filter(|id| **id != latest) {
        save_chords(&db, *dup, "older").await;
    }
    save_chords(&db, latest, "latest").await;

    db.merge_tracks(keeper, &dups, &[]).await.unwrap();
    assert_eq!(chord_rows(&db).await, [(keeper, "latest".to_string())]);
}

#[tokio::test]
async fn the_kept_songs_own_analysis_wins() {
    let db = setup_test_db().await;
    let (keeper, dups) = song_with_copies(&db, 2).await;
    save_chords(&db, keeper, "own").await;
    for dup in &dups {
        save_chords(&db, *dup, "copy").await;
    }

    db.merge_tracks(keeper, &dups, &[]).await.unwrap();
    assert_eq!(chord_rows(&db).await, [(keeper, "own".to_string())]);
}

const CORRECTED: &str = r#"[{"start_ms":0,"end_ms":2000,"chord":"Cmaj7"}]"#;

async fn save_corrected_chords(db: &Database, track_id: i64, file_hash: &str, corrections: &str) {
    save_chords(db, track_id, file_hash).await;
    db.save_chord_overrides(track_id, corrections)
        .await
        .unwrap();
}

#[tokio::test]
async fn merging_copies_keeps_hand_corrected_chords() {
    let db = setup_test_db().await;
    let (keeper, dups) = song_with_copies(&db, 4).await;
    save_corrected_chords(&db, dups[0], "corrected", CORRECTED).await;
    // Analysed later, but nobody corrected these.
    save_corrected_chords(&db, dups[1], "empty text", "").await;
    save_corrected_chords(&db, dups[2], "empty list", "[]").await;
    save_corrected_chords(&db, dups[3], "empty object", " {} ").await;

    db.merge_tracks(keeper, &dups, &[]).await.unwrap();

    assert_eq!(chord_rows(&db).await, [(keeper, "corrected".to_string())]);
    let kept = db.get_track_chords(keeper, "1").await.unwrap().unwrap();
    assert_eq!(kept.user_overrides_json.as_deref(), Some(CORRECTED));
}

#[tokio::test]
async fn hand_corrected_chords_win_over_the_kept_songs_automatic_ones() {
    let db = setup_test_db().await;
    let (keeper, dups) = song_with_copies(&db, 2).await;
    save_corrected_chords(&db, dups[0], "corrected", CORRECTED).await;
    save_chords(&db, dups[1], "automatic").await;
    save_chords(&db, keeper, "own").await;

    db.merge_tracks(keeper, &dups, &[]).await.unwrap();
    assert_eq!(chord_rows(&db).await, [(keeper, "corrected".to_string())]);

    // The kept song's own corrections stay, also when a copy was corrected later.
    let another = add(&db, "/m/another.flac", "Song", "A").await;
    save_corrected_chords(&db, another, "corrected later", CORRECTED).await;
    db.merge_tracks(keeper, &[another], &[]).await.unwrap();
    assert_eq!(chord_rows(&db).await, [(keeper, "corrected".to_string())]);
}

/// More copies than one statement takes, so they are merged in several steps.
#[tokio::test]
async fn hand_corrected_chords_win_among_very_many_copies() {
    let db = setup_test_db().await;
    let (keeper, dups) = song_with_copies(&db, 1_100).await;
    save_corrected_chords(&db, dups[1_050], "corrected first", CORRECTED).await;
    save_corrected_chords(&db, dups[550], "corrected last", CORRECTED).await;
    save_chords(&db, dups[0], "automatic").await;
    save_chords(&db, dups[1_099], "automatic").await;

    db.merge_tracks(keeper, &dups, &[]).await.unwrap();
    assert_eq!(
        chord_rows(&db).await,
        [(keeper, "corrected last".to_string())]
    );
}
