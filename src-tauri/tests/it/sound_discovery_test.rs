//! Background sound analysis (with a stand-in for the model) and song radio.

use audio_engine::sound_models::SOUND_MODEL_ID;
use audio_engine::{AnalysisError, MeasuredKeyBpm};
use auralune_desktop::setup::autoplay::{RADIO_LENGTH, song_radio};
use auralune_desktop::setup::sound_analysis::{ClipError, PassError, analyse_pending};
use auralune_desktop::setup::tempo_analysis::analyse_tempo_keys;
use std::path::PathBuf;
use std::time::Duration;
use storage::{Database, TrackRecord};

async fn add(db: &Database, path: &str, artist: &str) -> i64 {
    db.upsert_track(&TrackRecord {
        id: 0,
        path: path.to_string(),
        title: path.to_string(),
        artist: artist.to_string(),
        album_artist: None,
        album_id: None,
        disc_no: None,
        track_no: None,
        duration_ms: 180_000,
        format: "FLAC".to_string(),
        sample_rate: 44_100,
        channels: 2,
        bit_depth: Some(16),
        file_size: 1,
        modified_time: 1,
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
    })
    .await
    .unwrap()
}

/// Empty files that exist, removed on drop.
struct Files(PathBuf);

impl Files {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("auralune-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn file(&self, name: &str) -> String {
        let path = self.0.join(name);
        std::fs::write(&path, b"x").unwrap();
        path.to_string_lossy().to_string()
    }
}

impl Drop for Files {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[tokio::test]
async fn analysis_stores_results_and_leaves_missing_files_for_later() {
    let db = Database::new_in_memory().await.unwrap();
    let files = Files::new("analysis");
    let good = add(&db, &files.file("good.flac"), "A").await;
    let broken = add(&db, &files.file("broken.flac"), "A").await;
    let unmounted = add(&db, "/nonexistent/away.flac", "A").await;

    analyse_pending(
        &db,
        || true,
        Duration::ZERO,
        |track| {
            if track.id == broken {
                return Err(ClipError::File("cannot decode".to_string()));
            }
            Ok(vec![1.0, 0.0])
        },
    )
    .await
    .unwrap();

    assert_eq!(
        db.embeddings_of(SOUND_MODEL_ID, &[good, broken, unmounted])
            .await
            .unwrap(),
        [(good, vec![1.0, 0.0])]
    );
    let counts = db.embedding_counts(SOUND_MODEL_ID).await.unwrap();
    assert_eq!((counts.analysed, counts.failed, counts.total), (1, 1, 3));
    let pending = db.pending_embeddings(SOUND_MODEL_ID, 0, 10).await.unwrap();
    assert_eq!(
        pending.iter().map(|p| p.id).collect::<Vec<_>>(),
        [unmounted]
    );
}

#[tokio::test]
async fn a_broken_model_stops_the_pass_without_blaming_the_files() {
    let db = Database::new_in_memory().await.unwrap();
    let files = Files::new("broken-model");
    add(&db, &files.file("one.flac"), "A").await;
    add(&db, &files.file("two.flac"), "A").await;

    let mut asked = 0;
    let result = analyse_pending(
        &db,
        || true,
        Duration::ZERO,
        |_| {
            asked += 1;
            Err(ClipError::Model("cannot load".to_string()))
        },
    )
    .await;

    assert!(matches!(result, Err(PassError::Model(_))));
    assert_eq!(asked, 1);
    let counts = db.embedding_counts(SOUND_MODEL_ID).await.unwrap();
    assert_eq!((counts.analysed, counts.failed), (0, 0));
}

#[tokio::test]
async fn pausing_stops_before_the_next_track() {
    let db = Database::new_in_memory().await.unwrap();
    let files = Files::new("paused");
    add(&db, &files.file("one.flac"), "A").await;

    analyse_pending(
        &db,
        || false,
        Duration::ZERO,
        |_| panic!("nothing may be analysed while paused"),
    )
    .await
    .unwrap();
}

async fn embed(db: &Database, id: i64, embedding: &[f32]) {
    let pending = db.pending_embeddings(SOUND_MODEL_ID, 0, 100).await.unwrap();
    let track = pending.iter().find(|p| p.id == id).unwrap();
    db.save_embedding(track, SOUND_MODEL_ID, Some(embedding))
        .await
        .unwrap();
}

#[tokio::test]
async fn radio_starts_with_the_song_and_follows_its_sound() {
    let db = Database::new_in_memory().await.unwrap();
    let seed = add(&db, "/m/seed.flac", "Aiko").await;
    let different = add(&db, "/m/different.flac", "Nobody").await;
    let alike = add(&db, "/m/alike.flac", "Stranger").await;
    embed(&db, seed, &[1.0, 0.0]).await;
    embed(&db, different, &[0.0, 1.0]).await;
    embed(&db, alike, &[0.9, 0.1]).await;

    let radio = song_radio(&db, seed, 1_000_000, 7).await.unwrap().unwrap();

    let ids: Vec<i64> = radio.items.iter().filter_map(|i| i.track_id).collect();
    assert!(radio.by_sound);
    assert_eq!(ids, [seed, alike, different]);
}

#[tokio::test]
async fn radio_without_analysis_follows_the_tags() {
    let db = Database::new_in_memory().await.unwrap();
    let seed = add(&db, "/m/seed.flac", "Aiko").await;
    for index in 0..40 {
        add(&db, &format!("/m/other-{index}.flac"), "Other").await;
    }
    let same_artist = add(&db, "/m/same.flac", "Aiko").await;

    let radio = song_radio(&db, seed, 1_000_000, 7).await.unwrap().unwrap();

    let ids: Vec<i64> = radio.items.iter().filter_map(|i| i.track_id).collect();
    assert!(!radio.by_sound);
    assert_eq!(ids.len(), RADIO_LENGTH + 1);
    assert_eq!(ids[..2], [seed, same_artist]);
}

#[tokio::test]
async fn radio_needs_a_library_track() {
    let db = Database::new_in_memory().await.unwrap();
    assert!(song_radio(&db, 42, 1_000_000, 7).await.unwrap().is_none());
}

#[tokio::test]
async fn one_track_the_model_chokes_on_does_not_stop_the_pass() {
    let db = Database::new_in_memory().await.unwrap();
    let files = Files::new("chokes");
    add(&db, &files.file("one.flac"), "A").await;
    let odd = add(&db, &files.file("two.flac"), "A").await;
    add(&db, &files.file("three.flac"), "A").await;

    analyse_pending(
        &db,
        || true,
        Duration::ZERO,
        |track| {
            if track.id == odd {
                return Err(ClipError::Run("bad shape".to_string()));
            }
            Ok(vec![1.0, 0.0])
        },
    )
    .await
    .unwrap();

    let counts = db.embedding_counts(SOUND_MODEL_ID).await.unwrap();
    assert_eq!((counts.analysed, counts.failed), (2, 1));
}

#[tokio::test]
async fn a_model_that_keeps_failing_stops_the_pass_without_blaming_the_files() {
    let db = Database::new_in_memory().await.unwrap();
    let files = Files::new("keeps-failing");
    for name in ["one", "two", "three", "four"] {
        add(&db, &files.file(name), "A").await;
    }

    let mut asked = 0;
    let result = analyse_pending(
        &db,
        || true,
        Duration::ZERO,
        |_| {
            asked += 1;
            Err(ClipError::Run("out of memory".to_string()))
        },
    )
    .await;

    assert!(matches!(result, Err(PassError::Model(_))));
    assert_eq!(asked, 3);
    let counts = db.embedding_counts(SOUND_MODEL_ID).await.unwrap();
    assert_eq!((counts.analysed, counts.failed), (0, 0));
}

#[tokio::test]
async fn a_file_that_could_not_be_read_in_time_is_tried_again() {
    let db = Database::new_in_memory().await.unwrap();
    let files = Files::new("slow");
    let slow = add(&db, &files.file("slow.flac"), "A").await;

    analyse_pending(
        &db,
        || true,
        Duration::ZERO,
        |_| Err(ClipError::Later("timed out".to_string())),
    )
    .await
    .unwrap();

    let pending = db.pending_embeddings(SOUND_MODEL_ID, 0, 10).await.unwrap();
    assert_eq!(pending.iter().map(|p| p.id).collect::<Vec<_>>(), [slow]);
}

#[tokio::test]
async fn tempo_analysis_retries_decode_errors_and_records_unclear_tracks() {
    let db = Database::new_in_memory().await.unwrap();
    let files = Files::new("tempo");
    let good = add(&db, &files.file("good.flac"), "A").await;
    let broken = add(&db, &files.file("broken.flac"), "A").await;
    add(&db, &files.file("unclear.flac"), "A").await;
    let slow = add(&db, &files.file("slow.flac"), "A").await;
    let unmounted = add(&db, "/nonexistent/away.flac", "A").await;

    analyse_tempo_keys(
        &db,
        || true,
        Duration::ZERO,
        |path| {
            if path.ends_with("broken.flac") {
                return Err(AnalysisError::Pipeline("cannot decode".to_string()));
            }
            if path.ends_with("unclear.flac") {
                return Ok(MeasuredKeyBpm::default());
            }
            if path.ends_with("slow.flac") {
                return Err(AnalysisError::Timeout("busy disk".to_string()));
            }
            Ok(MeasuredKeyBpm {
                bpm: Some(120.0),
                key_name: Some("A m".to_string()),
            })
        },
    )
    .await
    .unwrap();

    let good = db.get_track_by_id(good).await.unwrap().unwrap();
    assert_eq!(
        (good.bpm, good.initial_key.as_deref()),
        (Some(120.0), Some("A m"))
    );
    let counts = db.tempo_key_counts().await.unwrap();
    assert_eq!((counts.analysed, counts.unclear, counts.total), (1, 1, 5));
    let pending = db.pending_tempo_keys().await.unwrap();
    assert_eq!(
        pending.iter().map(|p| p.id).collect::<Vec<_>>(),
        [broken, slow, unmounted]
    );
}

#[tokio::test]
async fn paused_tempo_analysis_listens_to_nothing() {
    let db = Database::new_in_memory().await.unwrap();
    let files = Files::new("tempo-paused");
    add(&db, &files.file("song.flac"), "A").await;

    analyse_tempo_keys(
        &db,
        || false,
        Duration::ZERO,
        |_| panic!("nothing may be measured while paused"),
    )
    .await
    .unwrap();
}
