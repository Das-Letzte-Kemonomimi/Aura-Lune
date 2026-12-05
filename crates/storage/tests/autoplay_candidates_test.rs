mod common;

use common::{make_dummy_track, setup_test_db};
use domain::autoplay::AutoplaySeed;
use storage::{Database, PlayEventUpsert, TrackRecord};

async fn add(db: &Database, name: &str, artist: &str, genre: Option<&str>) -> i64 {
    let record = TrackRecord {
        genre: genre.map(str::to_string),
        // A tag version above 0 makes the upsert keep the genre.
        tag_version: Some(storage::CURRENT_TAG_VERSION),
        ..make_dummy_track(&format!("/m/{name}.flac"), name, artist)
    };
    db.upsert_track(&record).await.unwrap()
}

fn seed(artist: &str, genre: &str) -> AutoplaySeed {
    AutoplaySeed {
        artists: vec![artist.to_string()],
        genres: vec![genre.to_string()],
        ..AutoplaySeed::default()
    }
}

fn ids(tracks: Vec<TrackRecord>) -> Vec<i64> {
    let mut ids: Vec<i64> = tracks.into_iter().map(|t| t.id).collect();
    ids.sort_unstable();
    ids
}

#[tokio::test]
async fn candidates_share_an_artist_or_a_whole_genre() {
    let db = setup_test_db().await;
    let queued = add(&db, "queued", "Aiko", Some("Pop")).await;
    let same_artist = add(&db, "artist", "aiko", None).await;
    let second_genre = add(&db, "genre", "Other", Some("Rock; Pop")).await;
    add(&db, "longer-genre", "Other", Some("Pop Punk")).await;
    add(&db, "unrelated", "Other", Some("Jazz")).await;
    add(&db, "untagged", "Other", None).await;

    let found = db
        .list_autoplay_candidates(&seed("Aiko", "pop"), &[queued], None, 100)
        .await
        .unwrap();

    assert_eq!(ids(found), vec![same_artist, second_genre]);
}

#[tokio::test]
async fn recently_played_tracks_are_left_out_only_with_a_cutoff() {
    let db = setup_test_db().await;
    let fresh = add(&db, "fresh", "Aiko", None).await;
    let recent = add(&db, "recent", "Aiko", None).await;
    sqlx::query("UPDATE tracks SET last_played_at = 2000 WHERE id = ?1;")
        .bind(recent)
        .execute(db.pool())
        .await
        .unwrap();
    let seed = seed("Aiko", "Pop");

    let filtered = db
        .list_autoplay_candidates(&seed, &[], Some(1000), 100)
        .await
        .unwrap();
    assert_eq!(ids(filtered), vec![fresh]);

    let all = db
        .list_autoplay_candidates(&seed, &[], None, 100)
        .await
        .unwrap();
    assert_eq!(ids(all), vec![fresh, recent]);
}

#[tokio::test]
async fn fallback_puts_favourites_first_and_excludes_the_queue() {
    let db = setup_test_db().await;
    let queued = add(&db, "queued", "A", None).await;
    let other = add(&db, "other", "B", None).await;
    let favourite = add(&db, "favourite", "C", None).await;
    db.toggle_favorite(favourite).await.unwrap();

    let first = db.list_autoplay_fallback(&[queued], 1).await.unwrap();
    assert_eq!(ids(first), vec![favourite]);

    let all = db.list_autoplay_fallback(&[queued], 10).await.unwrap();
    assert_eq!(ids(all), vec![other, favourite]);
}

#[tokio::test]
async fn skipped_ids_cover_only_recent_skips() {
    let db = setup_test_db().await;
    let old = add(&db, "old", "A", None).await;
    let recent = add(&db, "recent", "A", None).await;
    let finished = add(&db, "finished", "A", None).await;
    for (key, track_id, started_at, end_reason) in [
        ("k1", old, 100, "skipped"),
        ("k2", recent, 5_000, "skipped"),
        ("k3", finished, 5_000, "completed"),
    ] {
        db.upsert_play_event(&PlayEventUpsert {
            play_key: key.to_string(),
            track_id,
            started_at,
            ended_at: None,
            utc_offset_min: 0,
            listened_ms: 1_000,
            track_duration_ms: 180_000,
            end_position_ms: None,
            end_reason: Some(end_reason.to_string()),
            counted: false,
            seek_count: 0,
            pause_count: 0,
            shuffle: false,
            loop_mode: None,
            dsp_engine: None,
            tempo_ratio: None,
            pitch_semitones: None,
            eq_enabled: false,
            stems_active: false,
        })
        .await
        .unwrap();
    }

    assert_eq!(
        db.list_recently_skipped_ids(1_000).await.unwrap(),
        vec![recent]
    );
}
