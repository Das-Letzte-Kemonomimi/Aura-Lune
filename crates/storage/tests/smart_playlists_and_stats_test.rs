use storage::{Database, TrackRecord};

fn make_test_track(
    id_suffix: i64,
    title: &str,
    artist: &str,
    sample_rate: i64,
    bit_depth: i64,
    bpm: Option<f64>,
) -> TrackRecord {
    TrackRecord {
        id: 0,
        path: format!("/music/track_{id_suffix}.flac"),
        title: title.to_string(),
        artist: artist.to_string(),
        album_artist: None,
        album_id: None,
        disc_no: Some(1),
        track_no: Some(id_suffix),
        duration_ms: 240_000,
        format: "FLAC".to_string(),
        sample_rate,
        channels: 2,
        bit_depth: Some(bit_depth),
        file_size: 25_000_000,
        modified_time: 1700000000 + id_suffix,
        is_favorite: Some(false),
        play_count: Some(0),
        last_played_at: None,
        total_play_time_ms: Some(0),
        bpm,
        initial_key: Some("C Major".to_string()),
        replaygain_track_gain: Some(-4.2),
        replaygain_track_peak: Some(0.98),
        rating: Some(0),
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
async fn test_playback_statistics() {
    let db = Database::new_in_memory()
        .await
        .expect("DB should initialize in-memory");

    let t1 = make_test_track(1, "Track A", "Star Artist", 44100, 16, None);
    let t2 = make_test_track(2, "Track B", "Star Artist", 44100, 16, None);
    let t3 = make_test_track(3, "Track C", "Other Artist", 44100, 16, None);

    let id1 = db.upsert_track(&t1).await.expect("upsert t1");
    let id2 = db.upsert_track(&t2).await.expect("upsert t2");
    let id3 = db.upsert_track(&t3).await.expect("upsert t3");

    // Record plays: two counted plays of t1, one of t2 and t3, with their listened time.
    let now = now_secs();
    record_play(&db, id1, now - 600, 240_000, true).await;
    record_play(&db, id1, now - 300, 240_000, true).await;
    record_play(&db, id2, now - 200, 240_000, true).await;
    record_play(&db, id3, now - 100, 120_000, true).await;

    // Top played tracks check
    let top_played = db.list_top_played_tracks(5).await.expect("list top played");
    assert_eq!(top_played.len(), 3);
    assert_eq!(top_played[0].id, id1);
    assert_eq!(top_played[0].play_count, Some(2));

    // Reset track plays
    db.reset_track_plays(id1).await.expect("reset plays t1");
    let t1_after = db.get_track_by_id(id1).await.expect("get t1").unwrap();
    assert_eq!(t1_after.play_count, Some(0));
    assert_eq!(t1_after.total_play_time_ms, Some(0));
}

/// Writes one finished play event the way the ticker does.
async fn record_play(
    db: &Database,
    track_id: i64,
    started_at: i64,
    listened_ms: i64,
    counted: bool,
) {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let event = storage::PlayEventUpsert {
        play_key: format!("test-{}", SEQ.fetch_add(1, Ordering::Relaxed)),
        track_id,
        started_at,
        ended_at: Some(started_at + listened_ms / 1000),
        utc_offset_min: 0,
        listened_ms,
        track_duration_ms: 240_000,
        end_position_ms: Some(listened_ms),
        end_reason: Some("stopped".into()),
        counted,
        seek_count: 0,
        pause_count: 0,
        shuffle: false,
        loop_mode: Some("none".into()),
        dsp_engine: Some("Bypass".into()),
        tempo_ratio: Some(1.0),
        pitch_semitones: Some(0.0),
        eq_enabled: false,
        stems_active: false,
    };
    db.upsert_play_event(&event).await.expect("seed play event");
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}
