mod common;

use common::{make_dummy_track, setup_test_db};
use storage::{CURRENT_TAG_VERSION, Database};

fn temp_db_path(name: &str) -> std::path::PathBuf {
    std::env::temp_dir().join(format!(
        "auralune_migr_{}_{}_{}.db",
        name,
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ))
}

fn remove_db(path: &std::path::Path) {
    for suffix in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{}", path.display(), suffix));
    }
}

/// The pre-v10 play log, as databases below v22 still carry it.
const LISTENING_HISTORY_DDL: &str = "CREATE TABLE listening_history (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
         duration_ms INTEGER NOT NULL,
         played_at INTEGER NOT NULL
     );
     CREATE INDEX idx_listening_history_played ON listening_history(played_at);
     CREATE INDEX idx_listening_history_track ON listening_history(track_id);";

#[tokio::test]
async fn test_delete_track_with_playback_bookmark_cascades() {
    let db = setup_test_db().await;
    let track_id = db
        .upsert_track(&make_dummy_track("/music/bm.flac", "BM", "Artist"))
        .await
        .unwrap();
    db.save_bookmark(track_id, 42_000).await.unwrap();

    db.delete_track(track_id)
        .await
        .expect("Deleting a track with a bookmark must not break the foreign key");
    assert_eq!(db.get_bookmark(track_id).await.unwrap(), None);
}

#[tokio::test]
async fn test_fresh_database_reaches_latest_schema_version() {
    let db = setup_test_db().await;
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);
    assert_eq!(version, storage::schema::SCHEMA_VERSION);
}

/// A version 1 database (bookmarks without CASCADE, `album_artist` holding the album title)
/// is migrated correctly to version 2 on reopening, keeping its data.
#[tokio::test]
async fn test_upgrade_from_v1_fixes_bookmarks_fk_and_album_artist() {
    let path = temp_db_path("v1_upgrade");
    let (track_id, other_id) = {
        let db = Database::open(&path).await.unwrap();
        let pool = db.pool();
        // Recreate the v1 bookmark schema.
        sqlx::query(
            "DROP TABLE playback_bookmarks;
             CREATE TABLE playback_bookmarks (
                 track_id INTEGER PRIMARY KEY REFERENCES tracks(id),
                 position_ms INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );
             PRAGMA user_version = 1;",
        )
        .execute(pool)
        .await
        .unwrap();

        let album_id = db
            .upsert_album("Kimi no Na wa", "RADWIMPS", Some(2016), None, None)
            .await
            .unwrap();
        let mut legacy = make_dummy_track("/music/legacy.flac", "Zenzenzense", "RADWIMPS");
        legacy.album_id = Some(album_id);
        legacy.album_artist = Some("Kimi no Na wa".into()); // the old scanner's bug
        let track_id = db.upsert_track(&legacy).await.unwrap();

        let mut other = make_dummy_track("/music/other.flac", "Other", "Someone");
        other.album_id = Some(album_id);
        other.album_artist = Some("Custom AA".into()); // a correct value: leave it alone
        let other_id = db.upsert_track(&other).await.unwrap();

        db.save_bookmark(track_id, 1234).await.unwrap();
        db.pool().close().await;
        (track_id, other_id)
    };

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    assert_eq!(
        db.get_bookmark(track_id).await.unwrap(),
        Some(1234),
        "Bookmark kept"
    );
    let tracks = db.list_tracks().await.unwrap();
    let legacy = tracks.iter().find(|t| t.id == track_id).unwrap();
    assert_eq!(legacy.album_artist.as_deref(), Some("RADWIMPS"));
    let other = tracks.iter().find(|t| t.id == other_id).unwrap();
    assert_eq!(other.album_artist.as_deref(), Some("Custom AA"));

    db.delete_track(track_id)
        .await
        .expect("CASCADE after the migration");
    assert_eq!(db.get_bookmark(track_id).await.unwrap(), None);

    // Reopening is idempotent.
    db.pool().close().await;
    let db = Database::open(&path).await.unwrap();
    assert_eq!(db.list_tracks().await.unwrap().len(), 1);
    db.pool().close().await;
    remove_db(&path);
}

#[tokio::test]
async fn test_silence_bounds_cache_matches_threshold_and_file_version() {
    let db = setup_test_db().await;
    let id = db
        .upsert_track(&make_dummy_track("/music/s.flac", "S", "A"))
        .await
        .unwrap();
    let bounds = domain::SilenceBounds {
        start_ms: 1_200,
        end_ms: Some(180_000),
    };
    db.save_silence_bounds(id, -50.0, 1_700_000_000, &bounds)
        .await
        .unwrap();

    assert_eq!(
        db.get_silence_bounds(id, -50.0, 1_700_000_000)
            .await
            .unwrap(),
        Some(bounds)
    );
    assert_eq!(
        db.get_silence_bounds(id, -40.0, 1_700_000_000)
            .await
            .unwrap(),
        None,
        "another threshold"
    );
    assert_eq!(
        db.get_silence_bounds(id, -50.0, 1_700_000_999)
            .await
            .unwrap(),
        None,
        "file changed"
    );

    let updated = domain::SilenceBounds {
        start_ms: 0,
        end_ms: None,
    };
    db.save_silence_bounds(id, -50.0, 1_700_000_999, &updated)
        .await
        .unwrap();
    assert_eq!(
        db.get_silence_bounds(id, -50.0, 1_700_000_999)
            .await
            .unwrap(),
        Some(updated)
    );

    db.delete_track(id).await.unwrap();
    assert_eq!(
        db.get_silence_bounds(id, -50.0, 1_700_000_999)
            .await
            .unwrap(),
        None,
        "CASCADE"
    );
}

/// A database from before v1 (no statistics columns in `tracks`, no `release_mbid` in `albums`) opens
/// and migrates to the newest version: the indexes on the new columns are created only in step v1.
#[tokio::test]
async fn test_upgrade_from_pre_v1_database_adds_columns_and_indexes() {
    let path = temp_db_path("v0_upgrade");
    {
        let opts = sqlx::sqlite::SqliteConnectOptions::new()
            .filename(&path)
            .create_if_missing(true);
        let pool = sqlx::SqlitePool::connect_with(opts).await.unwrap();
        sqlx::query(
            "CREATE TABLE albums (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 title TEXT NOT NULL,
                 album_artist TEXT NOT NULL,
                 year INTEGER,
                 cover_path TEXT,
                 UNIQUE(title, album_artist)
             );
             CREATE TABLE tracks (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 path TEXT NOT NULL UNIQUE,
                 title TEXT NOT NULL,
                 artist TEXT NOT NULL,
                 album_artist TEXT,
                 album_id INTEGER REFERENCES albums(id),
                 disc_no INTEGER,
                 track_no INTEGER,
                 duration_ms INTEGER NOT NULL,
                 format TEXT NOT NULL,
                 sample_rate INTEGER NOT NULL,
                 channels INTEGER NOT NULL,
                 bit_depth INTEGER,
                 file_size INTEGER NOT NULL,
                 modified_time INTEGER NOT NULL
             );
             INSERT INTO tracks (path, title, artist, duration_ms, format, sample_rate, channels,
                                 file_size, modified_time)
             VALUES ('/music/old.flac', 'Old', 'Artist', 1000, 'flac', 44100, 2, 1, 1);",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool.close().await;
    }

    let db = Database::open(&path)
        .await
        .expect("a pre-v1 database must migrate");
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    let indexes: Vec<String> =
        sqlx::query_scalar("SELECT name FROM sqlite_master WHERE type = 'index';")
            .fetch_all(db.pool())
            .await
            .unwrap();
    for idx in [
        "idx_tracks_favorite_only",
        "idx_tracks_last_played",
        "idx_tracks_rating",
    ] {
        assert!(indexes.iter().any(|i| i == idx), "missing index {idx}");
    }
    let tracks = db.list_tracks().await.unwrap();
    assert_eq!(tracks.len(), 1, "pre-migration data kept");
    db.pool().close().await;
    remove_db(&path);
}

/// Performance pragmas apply on every pool connection, not only the first one.
#[tokio::test]
async fn test_performance_pragmas_apply_to_every_pooled_connection() {
    let path = temp_db_path("pragmas");
    let db = Database::open(&path).await.unwrap();
    let mut conns = Vec::new();
    for _ in 0..3 {
        conns.push(db.pool().acquire().await.unwrap());
    }
    for conn in conns.iter_mut() {
        let cache: i64 = sqlx::query_scalar("PRAGMA cache_size;")
            .fetch_one(&mut **conn)
            .await
            .unwrap();
        assert_eq!(cache, -64000);
    }
    drop(conns);
    db.pool().close().await;
    remove_db(&path);
}

/// A v3 database (no `added_at`) is upgraded on reopening: existing tracks get their file
/// modification time as the added date.
#[tokio::test]
async fn test_upgrade_from_v3_backfills_added_at_from_modified_time() {
    let path = temp_db_path("v3_added_at");
    {
        let db = Database::open(&path).await.unwrap();
        db.upsert_track(&make_dummy_track("/music/old.flac", "Old", "Artist"))
            .await
            .unwrap();
        sqlx::query(
            "DROP INDEX idx_tracks_added_at;
             ALTER TABLE tracks DROP COLUMN added_at;
             PRAGMA user_version = 3;",
        )
        .execute(db.pool())
        .await
        .unwrap();
    }

    let db = Database::open(&path).await.unwrap();
    let added_at: i64 = sqlx::query_scalar("SELECT added_at FROM tracks WHERE path = ?1;")
        .bind("/music/old.flac")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(added_at, 1_700_000_000);
    drop(db);
    remove_db(&path);
}

/// `added_at` is set when a track first enters the library and survives rescans.
#[tokio::test]
async fn test_upsert_sets_added_at_once_and_keeps_it_on_rescan() {
    let db = setup_test_db().await;
    let mut track = make_dummy_track("/music/new.flac", "New", "Artist");
    let id = db.upsert_track(&track).await.unwrap();
    let first = db.get_track_by_id(id).await.unwrap().unwrap().added_at;
    assert!(first.is_some_and(|t| t > 1_700_000_000));

    sqlx::query("UPDATE tracks SET added_at = 12345 WHERE id = ?1;")
        .bind(id)
        .execute(db.pool())
        .await
        .unwrap();
    track.title = "New (remaster)".to_string();
    db.upsert_track(&track).await.unwrap();
    let after = db.get_track_by_id(id).await.unwrap().unwrap();
    assert_eq!(after.added_at, Some(12345));
    assert_eq!(after.title, "New (remaster)");
}

/// Databases stamped at `user_version = 4` before `tracks.added_at` existed are repaired
/// in migration v5, and orphaned albums without tracks are pruned.
#[tokio::test]
async fn test_upgrade_from_broken_v4_repairs_added_at_and_prunes_empty_albums() {
    let path = temp_db_path("broken_v4");
    {
        let db = Database::open(&path).await.unwrap();
        let populated_album = db
            .upsert_album("With Track", "Artist A", Some(2020), None, None)
            .await
            .unwrap();
        let mut t = make_dummy_track("/music/keep.flac", "Keep", "Artist A");
        t.album_id = Some(populated_album);
        db.upsert_track(&t).await.unwrap();
        db.upsert_album("Orphaned Album", "Artist B", Some(2008), None, None)
            .await
            .unwrap();

        sqlx::query(
            "DROP INDEX IF EXISTS idx_tracks_added_at;
             ALTER TABLE tracks DROP COLUMN added_at;
             PRAGMA user_version = 4;",
        )
        .execute(db.pool())
        .await
        .unwrap();
    }

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    let added_at: i64 = sqlx::query_scalar("SELECT added_at FROM tracks WHERE path = ?1;")
        .bind("/music/keep.flac")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(added_at, 1_700_000_000);

    let albums = db.list_albums().await.unwrap();
    assert_eq!(albums.len(), 1);
    assert_eq!(albums[0].title, "With Track");

    drop(db);
    remove_db(&path);
}

#[tokio::test]
async fn test_upgrade_from_v6_migrates_track_waveforms_to_v7() {
    let path = temp_db_path("v6_waveform_upgrade");
    let track_id = {
        let db = Database::open(&path).await.unwrap();
        let tid = db
            .upsert_track(&make_dummy_track("/music/v6_wave.flac", "Wave", "Artist"))
            .await
            .unwrap();
        sqlx::query(
            "DROP TABLE track_waveforms;
             CREATE TABLE track_waveforms (
                 track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
                 sample_count INTEGER NOT NULL,
                 peaks_json TEXT NOT NULL,
                 created_at INTEGER NOT NULL
             );
             INSERT INTO track_waveforms (track_id, sample_count, peaks_json, created_at)
             VALUES (?1, 3, '[0.2,0.5,0.9]', 1700000000);
             PRAGMA user_version = 6;",
        )
        .bind(tid)
        .execute(db.pool())
        .await
        .unwrap();
        tid
    };

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    // Legacy row has empty analyzer_version so versioned FFT lookup treats it as a miss.
    assert!(
        db.get_track_waveform_profile(track_id, 3, "fft-v1", 1_700_000_000)
            .await
            .unwrap()
            .is_none()
    );
    // The old row's peaks survive the migration.
    let peaks: String =
        sqlx::query_scalar("SELECT peaks_json FROM track_waveforms WHERE track_id = ?1;")
            .bind(track_id)
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(peaks, "[0.2,0.5,0.9]");

    drop(db);
    remove_db(&path);
}

#[tokio::test]
async fn test_upgrade_from_v7_to_v8_updates_indexes_and_queue_cursor() {
    let path = temp_db_path("v7_to_v8_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        let tid = db
            .upsert_track(&make_dummy_track(
                "/music/v7_song.flac",
                "V7 Song",
                "Artist",
            ))
            .await
            .unwrap();
        let pid = db.create_playlist("V7 List").await.unwrap();
        db.add_track_to_playlist(pid, tid).await.unwrap();

        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_playlist_tracks_playlist ON playlist_tracks(playlist_id);
             CREATE INDEX IF NOT EXISTS idx_track_waveforms_track ON track_waveforms(track_id);
             DROP INDEX IF EXISTS idx_playlist_tracks_pos;
             CREATE TABLE queue_state_v7 (
                 id INTEGER PRIMARY KEY CHECK (id = 1),
                 queue_json TEXT NOT NULL,
                 updated_at INTEGER NOT NULL
             );
             DROP TABLE queue_state;
             ALTER TABLE queue_state_v7 RENAME TO queue_state;
             INSERT INTO queue_state (id, queue_json, updated_at)
             VALUES (1, '{\"items\":[{\"id\":\"q1\",\"track_id\":1,\"uri\":\"/music/v7_song.flac\",\"title\":\"V7 Song\",\"artist\":\"Artist\",\"album\":null,\"duration_ms\":180000}],\"current_index\":0,\"loop_mode\":\"None\",\"shuffle\":false,\"shuffle_order\":[0],\"shuffle_cursor\":0}', 1700000000);
             PRAGMA user_version = 7;",
        )
        .execute(db.pool())
        .await
        .unwrap();
    }

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    let indexes: Vec<String> =
        sqlx::query_scalar("SELECT name FROM sqlite_master WHERE type = 'index';")
            .fetch_all(db.pool())
            .await
            .unwrap();
    assert!(!indexes.contains(&"idx_playlist_tracks_playlist".to_string()));
    assert!(!indexes.contains(&"idx_track_waveforms_track".to_string()));
    assert!(indexes.contains(&"idx_playlist_tracks_pos".to_string()));

    let restored = db
        .load_queue_state()
        .await
        .unwrap()
        .expect("queue restored");
    assert_eq!(restored.items.len(), 1);
    assert_eq!(restored.current_index, Some(0));

    drop(db);
    remove_db(&path);
}

#[tokio::test]
async fn test_save_scanned_tracks_batch_matches_sequential_writes() {
    let batch_db = setup_test_db().await;
    let seq_db = setup_test_db().await;

    let scanned = vec![
        storage::ScannedTrack {
            record: make_dummy_track("/lib/a/1.flac", "One", "Artist 1"),
            album_title: "Album X".to_string(),
            album_artist: "Various".to_string(),
            year: Some(2020),
            cover_path: Some("/covers/x.jpg".to_string()),
            release_mbid: None,
        },
        storage::ScannedTrack {
            record: make_dummy_track("/lib/a/2.flac", "Two", "Artist 2"),
            album_title: "Album X".to_string(),
            album_artist: "Various".to_string(),
            year: None,
            cover_path: None,
            release_mbid: Some("mbid-1".to_string()),
        },
        storage::ScannedTrack {
            record: make_dummy_track("/lib/a/3.flac", "Three", "Artist 1"),
            album_title: "Album Y".to_string(),
            album_artist: "Artist 1".to_string(),
            year: Some(2022),
            cover_path: None,
            release_mbid: None,
        },
    ];

    let ids = batch_db
        .save_scanned_tracks(&scanned, &mut storage::ScanWriteCache::default())
        .await
        .unwrap();
    assert_eq!(ids.len(), 3);
    for item in &scanned {
        seq_db
            .save_scanned_track(
                &item.record,
                &item.album_title,
                &item.album_artist,
                item.year,
                item.cover_path.as_deref(),
                item.release_mbid.as_deref(),
            )
            .await
            .unwrap();
    }

    assert_eq!(
        batch_db.list_albums().await.unwrap().len(),
        seq_db.list_albums().await.unwrap().len()
    );
    let batch_tracks = batch_db.list_tracks().await.unwrap();
    let seq_tracks = seq_db.list_tracks().await.unwrap();
    assert_eq!(batch_tracks.len(), seq_tracks.len());
    for (bt, st) in batch_tracks.iter().zip(seq_tracks.iter()) {
        assert_eq!(bt.path, st.path);
        assert_eq!(bt.title, st.title);
        assert_eq!(bt.artist, st.artist);
    }
    let batch_x = batch_db
        .list_albums()
        .await
        .unwrap()
        .into_iter()
        .find(|a| a.title == "Album X")
        .unwrap();
    assert_eq!(batch_x.cover_path.as_deref(), Some("/covers/x.jpg"));
    assert_eq!(batch_x.release_mbid.as_deref(), Some("mbid-1"));
    assert_eq!(batch_x.year, Some(2020));
}

#[tokio::test]
async fn test_set_album_remote_cover_url_persists_and_clears() {
    let db = setup_test_db().await;
    let album_id = db
        .upsert_album(
            "Euphoria",
            "Kenshi",
            Some(2022),
            Some("/covers/e.jpg"),
            None,
        )
        .await
        .unwrap();
    assert_eq!(
        db.get_album_by_id(album_id)
            .await
            .unwrap()
            .unwrap()
            .remote_cover_url,
        None
    );

    db.set_album_remote_cover_url(album_id, Some("https://cdn.example.com/euphoria.jpg"))
        .await
        .unwrap();
    assert_eq!(
        db.get_album_by_id(album_id)
            .await
            .unwrap()
            .unwrap()
            .remote_cover_url
            .as_deref(),
        Some("https://cdn.example.com/euphoria.jpg")
    );

    db.set_album_remote_cover_url(album_id, None).await.unwrap();
    assert_eq!(
        db.get_album_by_id(album_id)
            .await
            .unwrap()
            .unwrap()
            .remote_cover_url,
        None
    );
}

/// v9 → v10 adds `play_events`, `tracks.genre` / `tag_version` and copies the legacy
/// `listening_history` rows into the new table.
#[tokio::test]
async fn test_upgrade_from_v9_backfills_play_events_from_listening_history() {
    let path = temp_db_path("v9_to_v10_upgrade");
    let (long_id, short_id) = {
        let db = Database::open(&path).await.unwrap();
        let mut long = make_dummy_track("/music/v9_long.flac", "Long", "Artist");
        long.duration_ms = 200_000;
        let long_id = db.upsert_track(&long).await.unwrap();
        let short_id = db
            .upsert_track(&make_dummy_track("/music/v9_short.flac", "Short", "Artist"))
            .await
            .unwrap();
        // Recreate the v9 shape: listening_history, no play_events, no genre / tag_version columns.
        sqlx::query(LISTENING_HISTORY_DDL)
            .execute(db.pool())
            .await
            .unwrap();
        sqlx::query(
            "DROP TABLE play_events;
             ALTER TABLE tracks DROP COLUMN genre;
             ALTER TABLE tracks DROP COLUMN tag_version;
             INSERT INTO listening_history (track_id, duration_ms, played_at) VALUES (?1, 120000, 1700000000);
             INSERT INTO listening_history (track_id, duration_ms, played_at) VALUES (?2, 4000, 1700001000);
             PRAGMA user_version = 9;",
        )
        .bind(long_id)
        .bind(short_id)
        .execute(db.pool())
        .await
        .unwrap();
        (long_id, short_id)
    };

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    type Row = (String, i64, i64, Option<i64>, i64, i64, String, bool);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT play_key, track_id, started_at, ended_at, listened_ms, track_duration_ms, end_reason, counted
         FROM play_events ORDER BY id;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    assert_eq!(rows.len(), 2);
    let (key, track, started, ended, listened, duration, reason, counted) = &rows[0];
    assert!(key.starts_with("legacy-"));
    assert_eq!(*track, long_id);
    assert_eq!(*started, 1_700_000_000 - 120);
    assert_eq!(*ended, Some(1_700_000_000));
    assert_eq!((*listened, *duration), (120_000, 200_000));
    assert_eq!(reason, "legacy");
    assert!(*counted);
    // Under the 15 s threshold the legacy row is not a counted play.
    assert_eq!(rows[1].1, short_id);
    assert!(!rows[1].7);

    // The new tracks columns exist with their defaults.
    let (genre, tag_version): (Option<String>, i64) =
        sqlx::query_as("SELECT genre, tag_version FROM tracks WHERE id = ?1;")
            .bind(long_id)
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!((genre, tag_version), (None, 0));

    drop(db);
    remove_db(&path);
}

/// v10 → v11 adds the refresh columns (`album_artist_tag`, `is_compilation`, `audio_md5`),
/// `track_path_aliases`, `artists.match_key` and `track_artists`, keeping existing rows.
#[tokio::test]
async fn test_upgrade_from_v10_adds_refresh_tables_and_columns() {
    let path = temp_db_path("v10_to_v11_upgrade");
    let track_id = {
        let db = Database::open(&path).await.unwrap();
        let track_id = db
            .upsert_track(&make_dummy_track("/music/v10.flac", "Song", "Artist"))
            .await
            .unwrap();
        sqlx::query("INSERT INTO artists (name) VALUES ('Artist');")
            .execute(db.pool())
            .await
            .unwrap();
        // Recreate the v10 shape.
        sqlx::query(
            "DROP TABLE track_artists;
             DROP TABLE track_path_aliases;
             DROP INDEX idx_artists_match_key;
             DROP INDEX idx_tracks_audio_md5;
             ALTER TABLE artists DROP COLUMN match_key;
             ALTER TABLE tracks DROP COLUMN album_artist_tag;
             ALTER TABLE tracks DROP COLUMN is_compilation;
             ALTER TABLE tracks DROP COLUMN audio_md5;
             PRAGMA user_version = 10;",
        )
        .execute(db.pool())
        .await
        .unwrap();
        track_id
    };

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    let (tag, compilation, md5): (Option<String>, i64, Option<String>) = sqlx::query_as(
        "SELECT album_artist_tag, is_compilation, audio_md5 FROM tracks WHERE id = ?1;",
    )
    .bind(track_id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!((tag, compilation, md5), (None, 0, None));

    let objects: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_master WHERE name IN
            ('track_path_aliases', 'track_artists', 'idx_artists_match_key',
             'idx_track_artists_artist', 'idx_track_path_aliases_track') ORDER BY name;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    assert_eq!(objects.len(), 5, "{objects:?}");

    let artist: (String, Option<String>) =
        sqlx::query_as("SELECT name, match_key FROM artists WHERE name = 'Artist';")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(artist, ("Artist".to_string(), None));

    drop(db);
    remove_db(&path);
}

#[tokio::test]
async fn test_upsert_keeps_audio_md5_only_for_unchanged_files() {
    let db = setup_test_db().await;
    let mut track = make_dummy_track("/music/md5.flac", "Song", "Artist");
    track.audio_md5 = Some("abc".into());
    track.album_artist_tag = Some("Album Artist".into());
    track.is_compilation = Some(true);
    let id = db.upsert_track(&track).await.unwrap();

    track.audio_md5 = None;
    db.upsert_track(&track).await.unwrap();
    let stored = db.get_track_by_id(id).await.unwrap().unwrap();
    assert_eq!(stored.audio_md5.as_deref(), Some("abc"));
    assert_eq!(stored.album_artist_tag.as_deref(), Some("Album Artist"));
    assert_eq!(stored.is_compilation, Some(true));

    track.file_size += 1;
    db.upsert_track(&track).await.unwrap();
    let stored = db.get_track_by_id(id).await.unwrap().unwrap();
    assert_eq!(stored.audio_md5, None, "a changed file drops the stale MD5");
}

/// Reopening a database whose built-in themes still hold low-contrast colours from an earlier
/// release upgrades those colours, keeps the user's wallpaper settings, and leaves custom
/// themes alone.
#[tokio::test]
async fn test_reopen_upgrades_retired_builtin_theme_colours() {
    let path = temp_db_path("theme_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        let mut sakura = db.get_theme("sakura-blossom").await.unwrap().unwrap();
        sakura.tokens.text_muted = "#be185d".to_string();
        sakura.overlay_opacity = 0.6;
        db.save_theme(&sakura).await.unwrap();

        let mut custom = sakura.clone();
        custom.id = "my-sakura".to_string();
        db.save_theme(&custom).await.unwrap();

        // Rows written before `text_on_accent` existed have no such key in their tokens.
        sqlx::query(
            "UPDATE themes SET tokens_json = json_remove(tokens_json, '$.text_on_accent') \
             WHERE id = 'tokyo-midnight';",
        )
        .execute(db.pool())
        .await
        .unwrap();
        let legacy = db.get_theme("tokyo-midnight").await.unwrap().unwrap();
        assert_eq!(legacy.tokens.text_on_accent, "#ffffff");
        db.pool().close().await;
    }

    let db = Database::open(&path).await.unwrap();
    let current = domain::default_themes()
        .into_iter()
        .find(|t| t.id == "sakura-blossom")
        .unwrap();
    let sakura = db.get_theme("sakura-blossom").await.unwrap().unwrap();
    assert_eq!(sakura.tokens.text_muted, current.tokens.text_muted);
    assert_eq!(sakura.overlay_opacity, 0.6);
    let custom = db.get_theme("my-sakura").await.unwrap().unwrap();
    assert_eq!(custom.tokens.text_muted, "#be185d");
    let tokyo = db.get_theme("tokyo-midnight").await.unwrap().unwrap();
    let tokyo_default = domain::default_themes()
        .into_iter()
        .find(|t| t.id == "tokyo-midnight")
        .unwrap();
    assert_eq!(tokyo.tokens, tokyo_default.tokens);

    drop(db);
    remove_db(&path);
}

/// v11 → v12 adds `tracks.year`, keeping existing track rows intact.
#[tokio::test]
async fn test_upgrade_from_v11_adds_tracks_year_column() {
    let path = temp_db_path("v11_to_v12_upgrade");
    let track_id = {
        let db = Database::open(&path).await.unwrap();
        let track_id = db
            .upsert_track(&make_dummy_track("/music/v11.flac", "Song", "Artist"))
            .await
            .unwrap();
        sqlx::query(
            "DROP INDEX idx_tracks_album_stats;
             ALTER TABLE tracks DROP COLUMN year;
             PRAGMA user_version = 11;",
        )
        .execute(db.pool())
        .await
        .unwrap();
        track_id
    };

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    let track = db.get_track_by_id(track_id).await.unwrap().unwrap();
    assert_eq!(track.year, None);

    drop(db);
    remove_db(&path);
}

/// v12 → v13 adds the per-device sound profile table, keeping existing settings.
#[tokio::test]
async fn test_upgrade_from_v12_adds_device_sound_profiles() {
    let path = temp_db_path("v12_to_v13_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        db.set_app_setting("audio_output_device", "alsa_output.test")
            .await
            .unwrap();
        sqlx::query(
            "DROP TABLE device_sound_profiles;
             PRAGMA user_version = 12;",
        )
        .execute(db.pool())
        .await
        .unwrap();
    }

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);
    assert!(db.list_device_sound_profiles().await.unwrap().is_empty());
    assert_eq!(
        db.get_app_setting("audio_output_device")
            .await
            .unwrap()
            .as_deref(),
        Some("alsa_output.test")
    );

    drop(db);
    remove_db(&path);
}

/// v13 → v14 adds the smart playlist table, keeping existing playlists.
#[tokio::test]
async fn test_upgrade_from_v13_adds_smart_playlists() {
    let path = temp_db_path("v13_to_v14_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        db.create_playlist("Road trip").await.unwrap();
        sqlx::query(
            "DROP TABLE smart_playlists;
             PRAGMA user_version = 13;",
        )
        .execute(db.pool())
        .await
        .unwrap();
    }

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);
    assert!(db.list_smart_playlists().await.unwrap().is_empty());
    assert_eq!(db.list_playlists().await.unwrap()[0].name, "Road trip");

    drop(db);
    remove_db(&path);
}

/// v14 → v15 adds `tracks.composer`; existing rows keep their data and are marked for a tag
/// re-read.
#[tokio::test]
async fn test_upgrade_from_v14_adds_tracks_composer_column() {
    let path = temp_db_path("v14_to_v15_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        sqlx::query(
            // Triggers of newer versions name the column, so SQLite would refuse to drop it.
            "DROP TRIGGER tracks_fts_insert;
             DROP TRIGGER tracks_fts_update;
             DROP TRIGGER tracks_fts_album_update;
             ALTER TABLE tracks DROP COLUMN composer;
             INSERT INTO tracks (path, title, artist, duration_ms, format, sample_rate, channels, file_size, modified_time, tag_version)
             VALUES ('/music/old.flac', 'Old', 'Artist', 1000, 'FLAC', 44100, 2, 10, 20, 3);
             PRAGMA user_version = 14;",
        )
        .execute(db.pool())
        .await
        .unwrap();
    }

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);
    let tracks = db.list_tracks().await.unwrap();
    assert_eq!(
        (tracks[0].title.as_str(), &tracks[0].composer),
        ("Old", &None)
    );
    assert_eq!(
        db.list_tracks_needing_tag_refresh(CURRENT_TAG_VERSION)
            .await
            .unwrap()
            .len(),
        1
    );

    drop(db);
    remove_db(&path);
}

/// v17 → v18 adds `tracks.source` and `tracks.source_url`, and subsequent rescans (`upsert_track`)
/// preserve both markers.
#[tokio::test]
async fn test_upgrade_from_v17_adds_track_source_columns() {
    let path = temp_db_path("v17_to_v18_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        sqlx::query(
            "DROP INDEX IF EXISTS idx_tracks_source;
             ALTER TABLE tracks DROP COLUMN source;
             ALTER TABLE tracks DROP COLUMN source_url;
             INSERT INTO tracks (path, title, artist, duration_ms, format, sample_rate, channels, file_size, modified_time)
             VALUES ('/music/local.flac', 'Local', 'Artist', 1000, 'FLAC', 44100, 2, 10, 20);
             PRAGMA user_version = 17;",
        )
        .execute(db.pool())
        .await
        .unwrap();
    }

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    let dl_track = make_dummy_track("/music/dl.opus", "Downloaded", "Artist");
    db.upsert_track(&dl_track).await.unwrap();
    let updated = db
        .mark_tracks_source(
            &["/music/dl.opus".to_string()],
            "ytdlp",
            Some("https://music.youtube.com/watch?v=abc"),
        )
        .await
        .unwrap();
    assert_eq!(updated, 1);

    // Rescanning the same path with `source: None` must keep the marker intact.
    db.upsert_track(&dl_track).await.unwrap();

    let local = db
        .get_track_by_path("/music/local.flac")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(local.source, None);
    assert_eq!(local.source_url, None);

    let marked = db
        .get_track_by_path("/music/dl.opus")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(marked.source.as_deref(), Some("ytdlp"));
    assert_eq!(
        marked.source_url.as_deref(),
        Some("https://music.youtube.com/watch?v=abc")
    );

    drop(db);
    remove_db(&path);
}

/// v18 -> v19 adds `description`, `updated_at`, `cover_path`, and `pinned` to `playlists`
/// and backfills `updated_at` from `created_at`.
#[tokio::test]
async fn test_upgrade_from_v18_adds_playlist_metadata_columns() {
    let path = temp_db_path("v18_to_v19_upgrade");
    let playlist_id: i64 = {
        let db = Database::open(&path).await.unwrap();
        sqlx::query(
            "CREATE TABLE playlists_v18 (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 name TEXT NOT NULL UNIQUE,
                 created_at INTEGER NOT NULL
             );
             INSERT INTO playlists_v18 (name, created_at) VALUES ('Retro Mix', 1700001234);
             DROP TABLE playlists;
             ALTER TABLE playlists_v18 RENAME TO playlists;
             PRAGMA user_version = 18;",
        )
        .execute(db.pool())
        .await
        .unwrap();
        sqlx::query_scalar("SELECT id FROM playlists WHERE name = 'Retro Mix';")
            .fetch_one(db.pool())
            .await
            .unwrap()
    };

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    let playlists = db.list_playlists().await.unwrap();
    let retro = playlists.iter().find(|p| p.id == playlist_id).unwrap();
    assert_eq!(retro.name, "Retro Mix");
    assert_eq!(retro.description, "");
    assert_eq!(retro.created_at, 1_700_001_234);
    assert_eq!(retro.updated_at, 1_700_001_234);
    assert!(!retro.pinned);
    assert_eq!(retro.custom_cover_url, None);

    drop(db);
    remove_db(&path);
}

#[tokio::test]
async fn test_upgrade_from_v19_adds_track_query_indexes() {
    let path = temp_db_path("v19_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        sqlx::query(
            "DROP INDEX IF EXISTS idx_tracks_title_nocase;
             DROP INDEX IF EXISTS idx_tracks_artist_nocase;
             DROP INDEX IF EXISTS idx_tracks_play_count;
             DROP INDEX IF EXISTS idx_tracks_added_at;
             DROP INDEX IF EXISTS idx_tracks_favorite_only;
             DROP INDEX IF EXISTS idx_tracks_rating;
             DROP INDEX IF EXISTS idx_tracks_format;
             PRAGMA user_version = 19;",
        )
        .execute(db.pool())
        .await
        .unwrap();
    }

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    let indexes: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'tracks';",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    for expected in [
        "idx_tracks_title_nocase",
        "idx_tracks_artist_nocase",
        "idx_tracks_play_count",
        "idx_tracks_added_at",
        "idx_tracks_favorite_only",
        "idx_tracks_rating",
        "idx_tracks_format",
    ] {
        assert!(
            indexes.iter().any(|name| name == expected),
            "Missing index {expected}"
        );
    }

    drop(db);
    remove_db(&path);
}

#[tokio::test]
async fn test_upgrade_from_v20_strips_windows_verbatim_paths() {
    let path = temp_db_path("v20_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        let pool = db.pool();
        sqlx::query("PRAGMA user_version = 20;")
            .execute(pool)
            .await
            .unwrap();

        let album_id = db
            .upsert_album(
                "Win Album",
                "Win Artist",
                Some(2025),
                Some(r"\\?\C:\Users\Alice\cache\cover.jpg"),
                None,
            )
            .await
            .unwrap();
        let mut t1 = make_dummy_track(r"\\?\C:\Users\Alice\Music\one.flac", "One", "Win Artist");
        t1.album_id = Some(album_id);
        let t1_id = db.upsert_track(&t1).await.unwrap();

        // Already-normalized duplicate collision must not abort the migration.
        let _clean_existing = db
            .upsert_track(&make_dummy_track(
                r"C:\Users\Alice\Music\two.flac",
                "Two Clean",
                "Win Artist",
            ))
            .await
            .unwrap();
        let _verbatim_dup = db
            .upsert_track(&make_dummy_track(
                r"\\?\C:\Users\Alice\Music\two.flac",
                "Two Verbatim",
                "Win Artist",
            ))
            .await
            .unwrap();

        // UNC verbatim path.
        let _unc_id = db
            .upsert_track(&make_dummy_track(
                r"\\?\UNC\nas\music\three.flac",
                "Three UNC",
                "Win Artist",
            ))
            .await
            .unwrap();

        sqlx::query(
            "INSERT INTO track_path_aliases (path, track_id, merged_at) VALUES (?1, ?2, 100);",
        )
        .bind(r"\\?\C:\Users\Alice\Music\alias.flac")
        .bind(t1_id)
        .execute(pool)
        .await
        .unwrap();

        db.set_app_setting(
            "library.scanRoots",
            r#"["\\\\?\\C:\\Users\\Alice\\Music","C:\\Users\\Alice\\Music","\\\\?\\UNC\\nas\\music"]"#,
        )
        .await
        .unwrap();
    }

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    let tracks = db.list_tracks().await.unwrap();
    assert!(
        tracks
            .iter()
            .any(|t| t.path == r"C:\Users\Alice\Music\one.flac")
    );
    assert!(tracks.iter().any(|t| t.path == r"\\nas\music\three.flac"));
    assert!(
        tracks
            .iter()
            .any(|t| t.path == r"C:\Users\Alice\Music\two.flac" && t.title == "Two Clean")
    );

    let cover: Option<String> =
        sqlx::query_scalar("SELECT cover_path FROM albums WHERE title = 'Win Album';")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(cover.as_deref(), Some(r"C:\Users\Alice\cache\cover.jpg"));

    let aliases = db.list_track_aliases().await.unwrap();
    assert!(
        aliases
            .iter()
            .any(|(p, _)| p == r"C:\Users\Alice\Music\alias.flac")
    );

    let roots_raw = db
        .get_app_setting("library.scanRoots")
        .await
        .unwrap()
        .unwrap();
    let roots: Vec<String> = serde_json::from_str(&roots_raw).unwrap();
    assert_eq!(
        roots,
        vec![
            r"C:\Users\Alice\Music".to_string(),
            r"\\nas\music".to_string()
        ]
    );

    drop(db);
    remove_db(&path);
}

/// v21 → v22 folds `listening_history` into `play_events` and drops it: rows v10 already copied
/// stay single, plays logged later by a downgraded app are rescued, and reopening the database
/// does not bring the table back.
#[tokio::test]
async fn test_upgrade_from_v21_rescues_late_plays_and_drops_listening_history() {
    let path = temp_db_path("v21_upgrade");
    let track_id = {
        let db = Database::open(&path).await.unwrap();
        let track_id = db
            .upsert_track(&make_dummy_track("/music/v21.flac", "Song", "Artist"))
            .await
            .unwrap();
        sqlx::query(LISTENING_HISTORY_DDL)
            .execute(db.pool())
            .await
            .unwrap();
        // Row 1 was copied by v10; row 2 was logged afterwards by an older app version.
        sqlx::query(
            "INSERT INTO listening_history (id, track_id, duration_ms, played_at)
             VALUES (1, ?1, 120000, 1700000000), (2, ?1, 60000, 1700001000);
             INSERT INTO play_events (play_key, track_id, started_at, ended_at, listened_ms, end_reason, counted)
             VALUES ('legacy-1', ?1, 1699999880, 1700000000, 120000, 'legacy', 1);
             PRAGMA user_version = 21;",
        )
        .bind(track_id)
        .execute(db.pool())
        .await
        .unwrap();
        db.pool().close().await;
        track_id
    };

    for _ in 0..2 {
        let db = Database::open(&path).await.unwrap();
        let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
            .fetch_one(db.pool())
            .await
            .unwrap();
        assert_eq!(version, 31);

        let plays: Vec<(String, i64, i64, i64, bool)> = sqlx::query_as(
            "SELECT play_key, track_id, started_at, listened_ms, counted FROM play_events ORDER BY play_key;",
        )
        .fetch_all(db.pool())
        .await
        .unwrap();
        assert_eq!(
            plays,
            vec![
                ("legacy-1".into(), track_id, 1_699_999_880, 120_000, true),
                ("legacy-2".into(), track_id, 1_700_000_940, 60_000, true),
            ]
        );

        let leftovers: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_master WHERE tbl_name = 'listening_history';",
        )
        .fetch_all(db.pool())
        .await
        .unwrap();
        assert!(leftovers.is_empty(), "left behind: {leftovers:?}");
        db.pool().close().await;
    }
    remove_db(&path);
}

#[tokio::test]
async fn test_windows_folder_counts_and_uri_lookup() {
    let db = setup_test_db().await;
    db.upsert_track(&make_dummy_track(
        r"C:\Users\Alice\Music\Anime\01 My Song.flac",
        "My Song",
        "Artist",
    ))
    .await
    .unwrap();
    db.upsert_track(&make_dummy_track(
        r"c:\users\alice\music\rock\02.mp3",
        "Rock",
        "Artist",
    ))
    .await
    .unwrap();
    db.upsert_track(&make_dummy_track(
        r"C:\Users\Alice\Music2\other.flac",
        "Other",
        "Artist",
    ))
    .await
    .unwrap();

    assert_eq!(
        db.count_tracks_under(r"C:\Users\Alice\Music")
            .await
            .unwrap(),
        2
    );
    assert_eq!(
        db.count_tracks_under(r"\\?\c:\users\alice\music\")
            .await
            .unwrap(),
        2
    );
    assert_eq!(
        db.tracks_under(r"C:\Users\Alice\Music")
            .await
            .unwrap()
            .len(),
        2
    );

    let found = db
        .find_track_by_path_or_uri("file:///C:/Users/Alice/Music/Anime/01%20My%20Song.flac")
        .await
        .unwrap();
    assert_eq!(found.as_ref().map(|t| t.title.as_str()), Some("My Song"));
}

/// v22 → v23 replaces the ascending indexes that v20 could not, and makes the tracks and albums
/// already in the library searchable.
#[tokio::test]
async fn test_upgrade_from_v22_replaces_indexes_and_fills_the_search_index() {
    let path = temp_db_path("v22_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        sqlx::query(
            "DROP TRIGGER tracks_fts_insert;
             DROP TRIGGER tracks_fts_update;
             DROP TRIGGER tracks_fts_delete;
             DROP TRIGGER tracks_fts_album_update;
             DROP TABLE tracks_fts;
             DROP INDEX idx_tracks_last_played;
             DROP INDEX idx_tracks_totals;
             DROP INDEX idx_tracks_path_lower;
             DROP INDEX idx_albums_title_norm;
             DROP INDEX idx_track_embeddings_model;
             CREATE INDEX idx_tracks_last_played ON tracks(last_played_at);
             CREATE INDEX idx_tracks_favorite ON tracks(is_favorite);
             INSERT INTO albums (id, title, album_artist) VALUES (1, 'Abbey Road', 'The Beatles');
             INSERT INTO tracks (path, title, artist, album_id, duration_ms, format, sample_rate, channels, file_size, modified_time)
             VALUES ('/music/old.flac', 'Something', 'Beatles', 1, 1000, 'FLAC', 44100, 2, 10, 20);
             PRAGMA user_version = 22;",
        )
        .execute(db.pool())
        .await
        .unwrap();
        db.pool().close().await;
    }

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);
    let indexes: Vec<(String, String)> = sqlx::query_as(
        "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    let sql_of = |name: &str| {
        indexes
            .iter()
            .find(|(index, _)| index == name)
            .map(|(_, sql)| sql.as_str())
    };
    assert!(sql_of("idx_tracks_last_played").unwrap().contains("DESC"));
    assert_eq!(sql_of("idx_tracks_favorite"), None);
    for name in [
        "idx_tracks_totals",
        "idx_tracks_path_lower",
        "idx_albums_title_norm",
        "idx_track_embeddings_model",
    ] {
        assert!(sql_of(name).is_some(), "missing {name}");
    }
    let found: Vec<i64> =
        sqlx::query_scalar("SELECT rowid FROM tracks_fts WHERE tracks_fts MATCH '\"bbey\"';")
            .fetch_all(db.pool())
            .await
            .unwrap();
    assert_eq!(found.len(), 1);

    db.pool().close().await;
    remove_db(&path);
}

/// v23 → v24 adds the table that remembers Discord cover lookups across restarts.
#[tokio::test]
async fn test_upgrade_from_v23_adds_discord_cover_lookups() {
    let path = temp_db_path("v23_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        sqlx::query(
            "DROP TABLE IF EXISTS discord_cover_lookups;
             PRAGMA user_version = 23;",
        )
        .execute(db.pool())
        .await
        .unwrap();
        db.pool().close().await;
    }

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);
    db.save_discord_cover_lookup("a---b", None, None, 60)
        .await
        .unwrap();
    assert_eq!(db.discord_cover_lookup("a---b").await.unwrap(), Some(None));

    db.pool().close().await;
    remove_db(&path);
}

/// 3.0.1 shipped v21, so this is the upgrade every listener takes: all steps in one open, on a
/// library with tracks, a playlist, plays and a queue.
#[tokio::test]
async fn test_upgrade_from_a_filled_v21_database_keeps_the_library() {
    let path = temp_db_path("v21_filled_upgrade");
    let (ids, playlist) = {
        let db = Database::open(&path).await.unwrap();
        let album = db
            .upsert_album("Abbey Road", "The Beatles", Some(1969), None, None)
            .await
            .unwrap();
        let mut ids = Vec::new();
        for (file, title) in [("one", "Something"), ("two", "夜明けの歌")] {
            let mut track = make_dummy_track(&format!("/music/{file}.flac"), title, "Beatles");
            track.album_id = Some(album);
            ids.push(db.upsert_track(&track).await.unwrap());
        }
        let playlist = db.create_playlist("Mix").await.unwrap();
        for &id in ids.iter().rev() {
            db.add_track_to_playlist(playlist, id).await.unwrap();
        }
        let item = domain::queue::QueueItem {
            id: "q1".into(),
            track_id: Some(ids[1]),
            uri: "/music/two.flac".into(),
            title: "夜明けの歌".into(),
            artist: "Beatles".into(),
            album: None,
            duration_ms: 1000,
        };
        let mut queue = domain::PlaybackQueue::default();
        queue.set_items(vec![item], Some(0));
        db.save_queue_state(&queue).await.unwrap();

        sqlx::query(LISTENING_HISTORY_DDL)
            .execute(db.pool())
            .await
            .unwrap();
        sqlx::query(
            "DROP TRIGGER tracks_fts_insert;
             DROP TRIGGER tracks_fts_update;
             DROP TRIGGER tracks_fts_delete;
             DROP TRIGGER tracks_fts_album_update;
             DROP TABLE tracks_fts;
             DROP TABLE discord_cover_lookups;
             DROP INDEX idx_tracks_last_played;
             DROP INDEX idx_tracks_totals;
             DROP INDEX idx_tracks_path_lower;
             DROP INDEX idx_albums_title_norm;
             DROP INDEX idx_track_embeddings_model;
             CREATE INDEX idx_tracks_last_played ON tracks(last_played_at);
             CREATE INDEX idx_tracks_favorite ON tracks(is_favorite);
             INSERT INTO listening_history (id, track_id, duration_ms, played_at)
             VALUES (1, ?1, 120000, 1700000000), (2, ?1, 60000, 1700001000);
             INSERT INTO play_events (play_key, track_id, started_at, ended_at, listened_ms, end_reason, counted)
             VALUES ('legacy-1', ?1, 1699999880, 1700000000, 120000, 'legacy', 1);
             PRAGMA user_version = 21;",
        )
        .bind(ids[0])
        .execute(db.pool())
        .await
        .unwrap();
        db.pool().close().await;
        (ids, playlist)
    };

    let db = Database::open(&path).await.unwrap();
    let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(version, 31);

    let summary = db.library_summary().await.unwrap();
    assert_eq!((summary.total_tracks, summary.total_albums), (2, 1));
    let played: (i64, i64) = sqlx::query_as("SELECT COUNT(*), SUM(listened_ms) FROM play_events;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(played, (2, 180_000));
    let in_playlist: Vec<i64> = db
        .get_playlist_tracks(playlist)
        .await
        .unwrap()
        .iter()
        .map(|t| t.id)
        .collect();
    assert_eq!(in_playlist, [ids[1], ids[0]]);
    let queue = db.load_queue_state().await.unwrap().expect("queue");
    assert_eq!(queue.current_item().map(|i| i.id.as_str()), Some("q1"));
    for (search, expected) in [("bbey", 2), ("夜明け", 1), ("Some", 1)] {
        let page = db
            .query_library_tracks(&storage::LibraryTrackQuery {
                search: Some(search.to_string()),
                page_size: 10,
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(page.total, expected, "search for {search}");
    }
    // Pages name an index with `INDEXED BY`, and SQLite fails a query whose index is missing.
    for field in [
        "",
        "title",
        "artist",
        "plays",
        "added",
        "duration",
        "last_played",
        "rating",
    ] {
        for order in ["asc", "desc"] {
            let page = db
                .query_library_tracks(&storage::LibraryTrackQuery {
                    sort_field: field.to_string(),
                    sort_order: order.to_string(),
                    page_size: 10,
                    ..Default::default()
                })
                .await
                .unwrap_or_else(|e| panic!("sort {field:?} {order}: {e}"));
            assert_eq!(page.total, 2, "sort {field:?} {order}");
        }
    }
    db.pool().close().await;
    remove_db(&path);
}

/// v24 → v25 joins the ~5 s pieces the pre-v10 logger wrote back into whole listens.
#[tokio::test]
async fn test_upgrade_from_v24_joins_the_pieces_of_old_plays() {
    const START: i64 = 1_720_000_000;
    let path = temp_db_path("v24_upgrade");
    let (song, other) = {
        let db = Database::open(&path).await.unwrap();
        let song = db
            .upsert_track(&make_dummy_track("/music/v24_a.flac", "Song", "Artist"))
            .await
            .unwrap();
        let other = db
            .upsert_track(&make_dummy_track("/music/v24_b.flac", "Other", "Artist"))
            .await
            .unwrap();
        // (track, start, pieces of 5 s): a 40 s track played twice in a row, a short piece of
        // another track, then the first track again after a break.
        let mut pieces = Vec::new();
        pieces.extend((0..16).map(|i| (song, START + i * 5)));
        pieces.push((other, START + 80));
        pieces.extend((0..2).map(|i| (song, START + 85 + i * 5)));
        pieces.extend((0..2).map(|i| (song, START + 200 + i * 5)));
        for (i, (track_id, at)) in pieces.into_iter().enumerate() {
            sqlx::query(
                "INSERT INTO play_events (play_key, track_id, started_at, ended_at, listened_ms,
                                          track_duration_ms, end_reason, counted)
                 VALUES (?1, ?2, ?3, ?3 + 5, 5000, 40000, 'legacy', 0);",
            )
            .bind(format!("legacy-{i}"))
            .bind(track_id)
            .bind(at)
            .execute(db.pool())
            .await
            .unwrap();
        }
        // A play from the current tracker is left alone.
        sqlx::query(
            "INSERT INTO play_events (play_key, track_id, started_at, listened_ms, end_reason)
             VALUES ('new', ?1, ?2, 5000, 'skipped');
             PRAGMA user_version = 24;",
        )
        .bind(song)
        .bind(START + 210)
        .execute(db.pool())
        .await
        .unwrap();
        db.pool().close().await;
        (song, other)
    };

    let db = Database::open(&path).await.unwrap();
    let listens: Vec<(i64, i64, i64, i64, bool)> = sqlx::query_as(
        "SELECT track_id, started_at, ended_at, listened_ms, counted
         FROM play_events WHERE end_reason = 'legacy' ORDER BY started_at;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    assert_eq!(
        listens,
        [
            (song, START, START + 40, 40_000, true),
            (song, START + 40, START + 80, 40_000, true),
            (other, START + 80, START + 85, 5_000, false),
            (song, START + 85, START + 95, 10_000, false),
            (song, START + 200, START + 210, 10_000, false),
        ]
    );
    // Local time of each play, whatever zone the test runs in.
    let wrong_offsets: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM play_events WHERE end_reason = 'legacy'
         AND started_at + utc_offset_min * 60 != unixepoch(started_at, 'unixepoch', 'localtime');",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(wrong_offsets, 0);
    let new_play: (i64, i64) = sqlx::query_as(
        "SELECT listened_ms, utc_offset_min FROM play_events WHERE play_key = 'new';",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(new_play, (5_000, 0));
    db.pool().close().await;
    remove_db(&path);
}

/// v26 → v27 adds `artist_aliases` and leaves the library as it is.
#[tokio::test]
async fn test_upgrade_from_v26_adds_artist_aliases() {
    let path = temp_db_path("v26_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        db.upsert_track(&make_dummy_track("/music/v26.flac", "Song", "Artist"))
            .await
            .unwrap();
        sqlx::query("DROP TABLE artist_aliases; PRAGMA user_version = 26;")
            .execute(db.pool())
            .await
            .unwrap();
        db.pool().close().await;
    }

    // A second start must not touch the saved merges.
    for merges in [0, 1] {
        let db = Database::open(&path).await.unwrap();
        let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
            .fetch_one(db.pool())
            .await
            .unwrap();
        assert_eq!(version, 31);
        assert_eq!(db.list_merged_artists().await.unwrap().len(), merges);
        assert_eq!(db.list_tracks().await.unwrap().len(), 1);
        db.merge_artists("Artist", "Other").await.unwrap();
        db.pool().close().await;
    }
    remove_db(&path);
}

/// The definition of every index, by name.
async fn index_definitions(db: &Database) -> Vec<(String, String)> {
    sqlx::query_as(
        "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap()
}

/// v27 → v28 swaps the album and artist indexes and adds those for sorting. An upgraded library
/// ends up with the same indexes as a new one, also after the next start.
#[tokio::test]
async fn test_upgrade_from_v27_replaces_indexes() {
    let fresh = index_definitions(&setup_test_db().await).await;
    let path = temp_db_path("v27_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        db.upsert_track(&make_dummy_track("/music/v27.flac", "Song", "Artist"))
            .await
            .unwrap();
        sqlx::query(
            "DROP INDEX idx_tracks_album_stats;
             DROP INDEX idx_tracks_album_order;
             DROP INDEX idx_tracks_bpm;
             DROP INDEX idx_tracks_modified_time;
             DROP INDEX idx_tracks_file_size;
             DROP INDEX idx_tracks_play_time;
             DROP INDEX idx_tracks_hires_totals;
             DROP INDEX idx_track_artists_artist;
             CREATE INDEX idx_track_artists_artist ON track_artists(artist_id, role);
             CREATE INDEX idx_tracks_album_id ON tracks(album_id);
             PRAGMA user_version = 27;",
        )
        .execute(db.pool())
        .await
        .unwrap();
        db.pool().close().await;
    }

    for _ in 0..2 {
        let db = Database::open(&path).await.unwrap();
        let version: i32 = sqlx::query_scalar("PRAGMA user_version;")
            .fetch_one(db.pool())
            .await
            .unwrap();
        assert_eq!(version, 31);
        assert_eq!(index_definitions(&db).await, fresh);
        assert_eq!(db.list_tracks().await.unwrap().len(), 1);
        db.pool().close().await;
    }
    remove_db(&path);
}

/// v30 → v31 adds `tracks.cover_hash` and its index. After going back a version it runs again, and
/// the pictures are read again: the older release does not notice when one changes.
#[tokio::test]
async fn test_upgrade_from_v30_adds_cover_hash_and_is_repeatable() {
    let fresh = index_definitions(&setup_test_db().await).await;
    let path = temp_db_path("v31_upgrade");
    {
        let db = Database::open(&path).await.unwrap();
        let mut track = make_dummy_track("/music/v30.flac", "Song", "Artist");
        track.tag_version = Some(4);
        db.upsert_track(&track).await.unwrap();
        sqlx::query(
            "DROP INDEX idx_tracks_album_cover_hash;
             ALTER TABLE tracks DROP COLUMN cover_hash;
             PRAGMA user_version = 30;",
        )
        .execute(db.pool())
        .await
        .unwrap();
        db.pool().close().await;
    }
    for hash in [None, Some("kept")] {
        let db = Database::open(&path).await.unwrap();
        let track = db.list_tracks().await.unwrap().remove(0);
        assert_eq!(track.cover_hash.as_deref(), hash);
        assert_eq!(index_definitions(&db).await, fresh);
        let outdated = db.list_tracks_needing_tag_refresh(CURRENT_TAG_VERSION);
        assert_eq!(
            outdated.await.unwrap().len(),
            1,
            "read again for its picture"
        );
        sqlx::query(
            "UPDATE tracks SET cover_hash = 'kept', tag_version = 5; PRAGMA user_version = 30;",
        )
        .execute(db.pool())
        .await
        .unwrap();
        db.pool().close().await;
    }
    remove_db(&path);
}
