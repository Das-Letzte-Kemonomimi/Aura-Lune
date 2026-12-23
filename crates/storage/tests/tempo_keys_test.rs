mod common;

use common::{make_dummy_track, setup_test_db};
use storage::{Database, TempoKeyCounts};

async fn add(db: &Database, name: &str, bpm: Option<f64>, key: Option<&str>) -> i64 {
    let mut track = make_dummy_track(&format!("/music/{name}.flac"), name, "Artist");
    track.bpm = bpm;
    track.initial_key = key.map(str::to_string);
    db.upsert_track(&track).await.unwrap()
}

async fn sql(db: &Database, query: &'static str) {
    sqlx::query(query).execute(db.pool()).await.unwrap();
}

async fn pending(db: &Database) -> Vec<i64> {
    let tracks = db.pending_tempo_keys().await.unwrap();
    tracks.iter().map(|track| track.id).collect()
}

#[tokio::test]
async fn tracks_with_something_unknown_are_pending_most_played_first() {
    let db = setup_test_db().await;
    add(&db, "known", Some(120.0), Some("8A")).await;
    let quiet = add(&db, "quiet", None, None).await;
    let played = add(&db, "played", Some(120.0), None).await;
    let chords = add(&db, "chords", None, None).await;
    assert_eq!(chords, 4);
    sql(
        &db,
        "INSERT INTO track_chords (track_id, file_hash, analyzer_version, beat_grid_json, chords_json, created_at, bpm, camelot)
         VALUES (4, 'h', 'v', '[]', '[]', 0, 100.0, '8B')",
    )
    .await;
    sql(
        &db,
        "INSERT INTO play_events (play_key, track_id, started_at, ended_at, listened_ms, track_duration_ms, counted, end_reason)
         VALUES ('p', 3, 1, 2, 1000, 1000, 1, 'finished')",
    )
    .await;

    assert_eq!(pending(&db).await, [played, quiet]);
}

#[tokio::test]
async fn results_fill_gaps_without_replacing_known_values() {
    let db = setup_test_db().await;
    let tagged = add(&db, "tagged", Some(95.0), None).await;
    let beatless = add(&db, "beatless", None, None).await;
    let tracks = db.pending_tempo_keys().await.unwrap();

    db.save_tempo_key(&tracks[0], Some(190.0), Some("A m"))
        .await
        .unwrap();
    db.save_tempo_key(&tracks[1], None, Some("C Maj"))
        .await
        .unwrap();

    let tagged = db.get_track_by_id(tagged).await.unwrap().unwrap();
    assert_eq!(
        (tagged.bpm, tagged.initial_key.as_deref()),
        (Some(95.0), Some("A m"))
    );
    assert_eq!(
        db.tempo_key_counts().await.unwrap(),
        TempoKeyCounts {
            analysed: 1,
            unclear: 1,
            total: 2
        }
    );
    assert!(pending(&db).await.is_empty());

    // A changed file is listened to again.
    sql(&db, "UPDATE tracks SET modified_time = modified_time + 1").await;
    assert_eq!(pending(&db).await, [beatless]);
}
