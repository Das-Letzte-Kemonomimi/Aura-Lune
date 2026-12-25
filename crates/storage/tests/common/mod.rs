use domain::smart_playlist::SmartRules;
use storage::{Database, PlayEventUpsert, TrackRecord};

#[allow(dead_code)]
pub async fn setup_test_db() -> Database {
    Database::new_in_memory()
        .await
        .expect("The in-memory test database should initialise")
}

#[allow(dead_code)]
pub fn make_dummy_track(path: &str, title: &str, artist: &str) -> TrackRecord {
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
    }
}

#[allow(dead_code)]
pub async fn add(db: &Database, path: &str, title: &str, artist: &str) -> i64 {
    db.upsert_track(&make_dummy_track(path, title, artist))
        .await
        .unwrap()
}

#[allow(dead_code)]
pub fn play(key: &str, track_id: i64, started_at: i64) -> PlayEventUpsert {
    PlayEventUpsert {
        play_key: key.to_string(),
        track_id,
        started_at,
        listened_ms: 60_000,
        track_duration_ms: 180_000,
        counted: true,
        ..PlayEventUpsert::default()
    }
}

/// A library with something in every part.
#[allow(dead_code)]
pub async fn full_library() -> Database {
    let db = setup_test_db().await;
    fill_library(&db).await;
    db
}

/// Puts something in every part of the empty library `db`.
#[allow(dead_code)]
pub async fn fill_library(db: &Database) {
    let one = add(db, "/music/one.flac", "One", "Ann").await;
    let two = add(db, "/music/two.flac", "Two", "Ben").await;
    db.toggle_favorite(one).await.unwrap();
    db.set_track_rating(two, 4).await.unwrap();
    db.save_bookmark(one, 42_000).await.unwrap();
    db.add_track_bookmark(two, "Solo", 90_000).await.unwrap();
    db.merge_artists("Benn", "Ben").await.unwrap();
    db.upsert_play_event(&play("a", one, 1_000)).await.unwrap();
    db.upsert_play_event(&play("b", two, 2_000)).await.unwrap();
    let list = db
        .create_playlist_with_details("Mix", "Mine", true)
        .await
        .unwrap();
    for id in [two, one] {
        db.add_track_to_playlist(list, id).await.unwrap();
    }
    db.save_smart_playlist(None, "Smart", &SmartRules::default())
        .await
        .unwrap();
    db.save_dsp_preset("Slow", "rubberband", 0.0, 0.8, 1.0)
        .await
        .unwrap();
    db.set_app_setting("app_language", "pl").await.unwrap();
    db.set_app_setting("bass_boost", "3").await.unwrap();
    db.set_app_setting("listenbrainz_token", "secret")
        .await
        .unwrap();
    db.set_app_setting("active_theme_id", "sakura-blossom")
        .await
        .unwrap();
}
