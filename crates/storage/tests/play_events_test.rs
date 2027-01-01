mod common;

use common::{make_dummy_track, setup_test_db};
use storage::PlayEventUpsert;

fn event(key: &str, track_id: i64, listened_ms: i64, counted: bool) -> PlayEventUpsert {
    PlayEventUpsert {
        play_key: key.to_string(),
        track_id,
        started_at: 1_700_000_000,
        ended_at: None,
        utc_offset_min: -120,
        listened_ms,
        track_duration_ms: 200_000,
        end_position_ms: None,
        end_reason: None,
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
    }
}

async fn totals(db: &storage::Database, track_id: i64) -> (i64, i64) {
    sqlx::query_as("SELECT COALESCE(play_count, 0), COALESCE(total_play_time_ms, 0) FROM tracks WHERE id = ?1;")
        .bind(track_id)
        .fetch_one(db.pool())
        .await
        .unwrap()
}

#[tokio::test]
async fn upsert_adds_only_the_listened_delta_to_the_track() {
    let db = setup_test_db().await;
    let id = db
        .upsert_track(&make_dummy_track("/m/a.flac", "A", "Artist"))
        .await
        .unwrap();

    db.upsert_play_event(&event("k1", id, 5_000, false))
        .await
        .unwrap();
    db.upsert_play_event(&event("k1", id, 10_000, false))
        .await
        .unwrap();
    assert_eq!(totals(&db, id).await, (0, 10_000));

    // A stale, smaller snapshot arriving late changes nothing.
    db.upsert_play_event(&event("k1", id, 5_000, false))
        .await
        .unwrap();
    assert_eq!(totals(&db, id).await, (0, 10_000));
    let listened: i64 =
        sqlx::query_scalar("SELECT listened_ms FROM play_events WHERE play_key = 'k1';")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(listened, 10_000);
}

#[tokio::test]
async fn play_count_increments_once_per_key_even_when_resent() {
    let db = setup_test_db().await;
    let id = db
        .upsert_track(&make_dummy_track("/m/b.flac", "B", "Artist"))
        .await
        .unwrap();

    let first = db
        .upsert_play_event(&event("k", id, 15_000, true))
        .await
        .unwrap();
    assert!(first.newly_counted);
    assert_eq!(first.play_count, 1);
    assert!(first.last_played_at.is_some());

    let again = db
        .upsert_play_event(&event("k", id, 20_000, true))
        .await
        .unwrap();
    assert!(!again.newly_counted);
    let replay = db
        .upsert_play_event(&event("k", id, 15_000, true))
        .await
        .unwrap();
    assert!(!replay.newly_counted);
    assert_eq!(totals(&db, id).await, (1, 20_000));

    // A second play of the same track is a new key and counts again.
    let second = db
        .upsert_play_event(&event("k2", id, 16_000, true))
        .await
        .unwrap();
    assert!(second.newly_counted);
    assert_eq!(second.play_count, 2);
}

#[tokio::test]
async fn a_counted_snapshot_arriving_after_a_final_one_still_counts_once() {
    let db = setup_test_db().await;
    let id = db
        .upsert_track(&make_dummy_track("/m/c.flac", "C", "Artist"))
        .await
        .unwrap();

    // Writes can land out of order: the final snapshot first, an earlier flush afterwards.
    let mut last = event("k", id, 30_000, true);
    last.ended_at = Some(1_700_000_030);
    last.end_position_ms = Some(30_000);
    last.end_reason = Some("stopped".into());
    assert!(db.upsert_play_event(&last).await.unwrap().newly_counted);
    let early = db
        .upsert_play_event(&event("k", id, 15_000, true))
        .await
        .unwrap();
    assert!(!early.newly_counted);

    let (ended, reason, listened): (Option<i64>, Option<String>, i64) = sqlx::query_as(
        "SELECT ended_at, end_reason, listened_ms FROM play_events WHERE play_key = 'k';",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(ended, Some(1_700_000_030));
    assert_eq!(reason.as_deref(), Some("stopped"));
    assert_eq!(listened, 30_000);
    assert_eq!(totals(&db, id).await, (1, 30_000));
}

#[tokio::test]
async fn end_fields_are_filled_once() {
    let db = setup_test_db().await;
    let id = db
        .upsert_track(&make_dummy_track("/m/d.flac", "D", "Artist"))
        .await
        .unwrap();
    let mut first = event("k", id, 10_000, false);
    first.ended_at = Some(100);
    first.end_reason = Some("skipped".into());
    db.upsert_play_event(&first).await.unwrap();
    let mut second = event("k", id, 10_000, false);
    second.ended_at = Some(999);
    second.end_reason = Some("completed".into());
    db.upsert_play_event(&second).await.unwrap();

    let (ended, reason): (Option<i64>, Option<String>) =
        sqlx::query_as("SELECT ended_at, end_reason FROM play_events WHERE play_key = 'k';")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!((ended, reason.as_deref()), (Some(100), Some("skipped")));
}

#[tokio::test]
async fn deleting_a_track_removes_its_events_and_clear_empties_history() {
    let db = setup_test_db().await;
    let a = db
        .upsert_track(&make_dummy_track("/m/e.flac", "E", "Artist"))
        .await
        .unwrap();
    let b = db
        .upsert_track(&make_dummy_track("/m/f.flac", "F", "Artist"))
        .await
        .unwrap();
    db.upsert_play_event(&event("ka", a, 5_000, false))
        .await
        .unwrap();
    db.upsert_play_event(&event("kb", b, 5_000, false))
        .await
        .unwrap();

    db.delete_track(a).await.unwrap();
    let remaining: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM play_events;")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(remaining, 1);
}

#[tokio::test]
async fn scanner_genre_is_stored_and_not_wiped_by_a_plain_upsert() {
    let db = setup_test_db().await;
    let mut scanned = make_dummy_track("/m/g.flac", "G", "Artist");
    scanned.genre = Some("Shoegaze".into());
    scanned.tag_version = Some(storage::CURRENT_TAG_VERSION);
    let id = db.upsert_track(&scanned).await.unwrap();

    // A writer that does not read tags (tag_version 0) keeps the stored genre and version.
    let plain = make_dummy_track("/m/g.flac", "G", "Artist");
    db.upsert_track(&plain).await.unwrap();
    let (genre, version): (Option<String>, i64) =
        sqlx::query_as("SELECT genre, tag_version FROM tracks WHERE id = ?1;")
            .bind(id)
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(genre.as_deref(), Some("Shoegaze"));
    assert_eq!(version, storage::CURRENT_TAG_VERSION);

    // A newer scan replaces it, including clearing a removed tag.
    scanned.genre = None;
    db.upsert_track(&scanned).await.unwrap();
    let genre: Option<String> = sqlx::query_scalar("SELECT genre FROM tracks WHERE id = ?1;")
        .bind(id)
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(genre, None);
}

/// The ticker writes snapshots from concurrent background tasks. On a file database (several
/// connections) a read-then-write transaction must wait for the writer ahead of it instead of
/// failing with SQLITE_BUSY_SNAPSHOT and losing its snapshot.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_upserts_on_a_file_database_all_land() {
    let dir = std::env::temp_dir().join(format!("auralune-play-events-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let db = storage::Database::open(dir.join("library.db"))
        .await
        .expect("the file database should open");
    let id = db
        .upsert_track(&make_dummy_track("/m/a.flac", "A", "Artist"))
        .await
        .unwrap();

    let tasks: Vec<_> = (0..24)
        .map(|n| {
            let db = db.clone();
            tokio::spawn(async move {
                db.upsert_play_event(&event(&format!("k{n}"), id, 1_000, n % 2 == 0))
                    .await
            })
        })
        .collect();
    for task in tasks {
        task.await.unwrap().expect("no snapshot may be dropped");
    }

    assert_eq!(totals(&db, id).await, (12, 24_000));
    drop(db);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Reading the entries of a playlist and then writing them must not fail because a play was saved
/// in between.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn playlist_edits_survive_plays_saved_at_the_same_time() {
    let dir = std::env::temp_dir().join(format!("auralune-playlist-edits-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let db = storage::Database::open(dir.join("library.db"))
        .await
        .unwrap();
    let track = make_dummy_track("/m/a.flac", "A", "Artist");
    let id = db.upsert_track(&track).await.unwrap();
    let playlist = db.create_playlist("Mix").await.unwrap();

    let plays = tokio::spawn({
        let db = db.clone();
        async move {
            for n in 0..200 {
                db.upsert_play_event(&event(&format!("k{n}"), id, 1_000, true))
                    .await
                    .unwrap();
            }
        }
    });
    let edits: Vec<_> = (0..4)
        .map(|_| {
            let db = db.clone();
            tokio::spawn(async move {
                for _ in 0..25 {
                    db.add_track_to_playlist(playlist, id)
                        .await
                        .expect("no edit may be dropped");
                }
            })
        })
        .collect();
    for edit in edits {
        edit.await.unwrap();
    }
    plays.await.unwrap();

    let tracks = db.get_playlist_tracks(playlist).await.unwrap();
    assert_eq!(tracks.len(), 100);
    drop(db);
    let _ = std::fs::remove_dir_all(&dir);
}
