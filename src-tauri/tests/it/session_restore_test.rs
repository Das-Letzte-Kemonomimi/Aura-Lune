use audio_engine::AudioEngine;
use auralune_desktop::commands::playback::status_duration_ms;
use auralune_desktop::setup::restore::{
    RESTORE_SESSION_SETTING, apply_startup_audio_settings, restore_startup_state,
    resume_position_ms,
};
use auralune_desktop::setup::session::{
    SESSION_SETTING_KEY, SavedSessionState, build_session_snapshot, is_demo_session_state,
};
use domain::PlaybackState;
use domain::queue::{LoopMode, PlaybackQueue, QueueItem};
use gst::prelude::*;
use gstreamer as gst;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use storage::{Database, TrackRecord};

pub(crate) fn temp_test_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("auralune_{tag}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("create temp test dir");
    dir
}

fn fixture_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("tests/fixtures")
        .join(name)
}

pub(crate) fn dummy_track(path: &str, title: &str, artist: &str) -> TrackRecord {
    TrackRecord {
        id: 0,
        path: path.to_string(),
        title: title.to_string(),
        artist: artist.to_string(),
        album_artist: None,
        album_id: None,
        disc_no: Some(1),
        track_no: Some(1),
        duration_ms: 56_820,
        format: "FLAC".to_string(),
        sample_rate: 44_100,
        channels: 2,
        bit_depth: Some(16),
        file_size: 1_000_000,
        modified_time: 1_700_000_000,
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

#[test]
fn restore_startup_disabled_clears_queue_cursor_and_does_not_load_session() {
    let dir = temp_test_dir("session_disabled");
    let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
    let db = rt
        .block_on(Database::open(&dir.join("lib.db")))
        .expect("open db");
    let lib_file = fixture_path("Skrzydła Białe.flac");
    rt.block_on(db.upsert_track(&dummy_track(
        lib_file.to_str().unwrap(),
        "Library Track",
        "Library Artist",
    )))
    .expect("upsert library track");

    let engine = AudioEngine::new().expect("engine init");
    let wav = fixture_path("test_sine_440hz.wav");
    let saved_queue = PlaybackQueue {
        items: vec![QueueItem {
            id: "q-prev-0".to_string(),
            track_id: None,
            uri: wav.to_str().unwrap().to_string(),
            title: "Prev Track".to_string(),
            artist: "Prev Artist".to_string(),
            album: None,
            duration_ms: 1000,
        }],
        current_index: Some(0),
        loop_mode: LoopMode::Queue,
        shuffle: false,
        shuffle_order: Vec::new(),
        shuffle_cursor: 0,
        active_stream: None,
        items_revision: 1,
        vacated_slot: None,
        cleared_by_user: false,
    };

    let session_json = serde_json::to_string(&SavedSessionState {
        version: Some(2),
        uri: Some(wav.to_str().unwrap().to_string()),
        position_ms: Some(500),
        is_demo: Some(false),
        ..Default::default()
    })
    .unwrap();

    let mut settings = HashMap::new();
    settings.insert(RESTORE_SESSION_SETTING.to_string(), "false".to_string());
    settings.insert(SESSION_SETTING_KEY.to_string(), session_json);

    let restored = rt.block_on(restore_startup_state(
        &db,
        &engine,
        &settings,
        Some(saved_queue),
        Some(0.75),
    ));
    assert!(restored.radio.is_none());
    assert!(restored.item.is_none());
    assert_eq!(engine.queue().items.len(), 1);
    assert_eq!(engine.queue().current_index, None);
    assert!(engine.current_item().is_none());
    assert_eq!(engine.current_uri(), None);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn unindexed_user_file_is_not_mistaken_for_demo_or_replaced_by_library() {
    let dir = temp_test_dir("session_unindexed");
    let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
    let db = rt
        .block_on(Database::open(&dir.join("lib.db")))
        .expect("open db");
    let lib_file = fixture_path("Skrzydła Białe.flac");
    rt.block_on(db.upsert_track(&dummy_track(
        lib_file.to_str().unwrap(),
        "Library First Track",
        "Library Artist",
    )))
    .expect("upsert library track");

    let unindexed_wav = fixture_path("test_sine_440hz.wav");
    let engine = AudioEngine::new().expect("engine init");

    let session = SavedSessionState {
        version: Some(2),
        uri: Some(unindexed_wav.to_str().unwrap().to_string()),
        queue_item_id: Some("drop-unindexed-1".to_string()),
        track_id: None,
        title: Some("Dropped Unindexed WAV".to_string()),
        artist: Some("Local File".to_string()),
        duration_ms: Some(1000),
        position_ms: Some(450),
        is_demo: Some(false),
        ..Default::default()
    };
    assert!(!is_demo_session_state(
        &session,
        unindexed_wav.to_str().unwrap()
    ));

    // Also verify legacy v1 sessions without `is_demo` don't misclassify unindexed files.
    let mut legacy_unindexed = session.clone();
    legacy_unindexed.is_demo = None;
    assert!(!is_demo_session_state(
        &legacy_unindexed,
        unindexed_wav.to_str().unwrap()
    ));

    let mut settings = HashMap::new();
    settings.insert(RESTORE_SESSION_SETTING.to_string(), "true".to_string());
    settings.insert(
        SESSION_SETTING_KEY.to_string(),
        serde_json::to_string(&session).unwrap(),
    );

    rt.block_on(restore_startup_state(&db, &engine, &settings, None, None));
    let current = engine
        .current_item()
        .expect("unindexed session item restored");
    assert_eq!(current.title, "Dropped Unindexed WAV");
    assert_eq!(engine.position().map(|d| d.as_millis() as u64), Some(450));

    // The audio is loaded afterwards, in the background, and keeps the position.
    assert_eq!(engine.current_uri(), None);
    assert!(engine.preload_current().expect("load the restored track"));
    assert_eq!(
        engine.current_uri().as_deref(),
        Some(audio_engine::uri::media_uri(unindexed_wav.to_str().unwrap()).as_str())
    );
    assert_eq!(engine.position().map(|d| d.as_millis() as u64), Some(450));

    let _ = engine.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn duplicate_queue_entries_preserve_exact_queue_item_id_and_snapshot() {
    let dir = temp_test_dir("session_dup_queue");
    let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
    let db = rt
        .block_on(Database::open(&dir.join("lib.db")))
        .expect("open db");
    let wav = fixture_path("test_sine_440hz.wav");
    let wav_str = wav.to_str().unwrap().to_string();

    let mk = |id: &str| QueueItem {
        id: id.to_string(),
        track_id: None,
        uri: wav_str.clone(),
        title: "Sine".to_string(),
        artist: "Tester".to_string(),
        album: None,
        duration_ms: 1000,
    };

    let saved_queue = PlaybackQueue {
        items: vec![mk("copy-0"), mk("copy-1"), mk("copy-2")],
        current_index: Some(2),
        loop_mode: LoopMode::None,
        shuffle: false,
        shuffle_order: Vec::new(),
        shuffle_cursor: 0,
        active_stream: None,
        items_revision: 1,
        vacated_slot: None,
        cleared_by_user: false,
    };

    let session = SavedSessionState {
        version: Some(2),
        uri: Some(wav_str.clone()),
        queue_item_id: Some("copy-2".to_string()),
        track_id: None,
        title: Some("Sine".to_string()),
        artist: Some("Tester".to_string()),
        duration_ms: Some(1000),
        position_ms: Some(300),
        is_demo: Some(false),
        ..Default::default()
    };

    let mut settings = HashMap::new();
    settings.insert(RESTORE_SESSION_SETTING.to_string(), "true".to_string());
    settings.insert(
        SESSION_SETTING_KEY.to_string(),
        serde_json::to_string(&session).unwrap(),
    );

    let engine = Arc::new(AudioEngine::new().expect("engine init"));
    rt.block_on(restore_startup_state(
        &db,
        &engine,
        &settings,
        Some(saved_queue),
        None,
    ));

    assert_eq!(engine.queue().current_index, Some(2));
    assert_eq!(
        engine.current_item().as_ref().map(|i| i.id.as_str()),
        Some("copy-2")
    );

    let snap = build_session_snapshot(&engine, None);
    assert_eq!(snap.version, Some(2));
    assert_eq!(snap.queue_item_id.as_deref(), Some("copy-2"));
    assert_eq!(snap.position_ms, Some(300));
    assert_eq!(snap.is_demo, Some(false));

    let _ = engine.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn restored_session_position_advances_on_the_first_play() {
    gst::init().expect("gstreamer init");
    let sink = gst::parse::bin_from_description(
        "audioconvert ! audioresample ! audio/x-raw,format=F32LE,rate=44100,channels=2 \
         ! fakesink sync=true",
        true,
    )
    .expect("clocked fakesink");
    let engine = AudioEngine::with_sink(sink.upcast()).expect("engine init");
    engine
        .set_dsp_engine(dsp_api::DspEngine::RubberBand)
        .expect("enable restored DSP engine");

    let dir = temp_test_dir("session_first_play");
    let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
    let db = rt
        .block_on(Database::open(&dir.join("lib.db")))
        .expect("open db");
    let wav = fixture_path("test_sine_440hz.wav");
    let uri = wav.to_str().unwrap().to_string();
    let item = QueueItem {
        id: "restored-current".to_string(),
        track_id: None,
        uri: uri.clone(),
        title: "Sine".to_string(),
        artist: "Tester".to_string(),
        album: None,
        duration_ms: 1000,
    };
    let saved_queue = PlaybackQueue {
        items: vec![item],
        current_index: Some(0),
        ..Default::default()
    };
    let session = SavedSessionState {
        version: Some(2),
        uri: Some(uri),
        queue_item_id: Some("restored-current".to_string()),
        position_ms: Some(300),
        duration_ms: Some(1000),
        is_demo: Some(false),
        ..Default::default()
    };
    let mut settings = HashMap::new();
    settings.insert(RESTORE_SESSION_SETTING.to_string(), "true".to_string());
    settings.insert(
        SESSION_SETTING_KEY.to_string(),
        serde_json::to_string(&session).unwrap(),
    );

    rt.block_on(restore_startup_state(
        &db,
        &engine,
        &settings,
        Some(saved_queue),
        None,
    ));
    assert_eq!(engine.position(), Some(Duration::from_millis(300)));
    engine.play_with_fade(true).expect("play restored session");

    let deadline = Instant::now() + Duration::from_secs(2);
    let mut progressed = false;
    while Instant::now() < deadline {
        let _ = engine.poll_events();
        if engine
            .position()
            .is_some_and(|position| position > Duration::from_millis(350))
        {
            progressed = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }

    assert!(
        progressed,
        "playback did not advance from the restored position"
    );
    let _ = engine.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn restore_startup_keeps_autoplay_off_for_a_queue_the_user_cleared() {
    let dir = temp_test_dir("session_cleared");
    let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
    let db = rt
        .block_on(Database::open(&dir.join("lib.db")))
        .expect("open db");
    let engine = AudioEngine::new().expect("engine init");
    let saved_queue = PlaybackQueue {
        cleared_by_user: true,
        ..Default::default()
    };

    rt.block_on(restore_startup_state(
        &db,
        &engine,
        &HashMap::new(),
        Some(saved_queue),
        None,
    ));

    assert!(engine.queue().cleared_by_user);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_restored_position_stays_a_margin_short_of_the_end_of_the_track() {
    let item = QueueItem {
        id: "q".to_string(),
        track_id: None,
        uri: "/music/a.flac".to_string(),
        title: "A".to_string(),
        artist: "Artist".to_string(),
        album: None,
        duration_ms: 60_000,
    };
    let saved = |position_ms: Option<u64>, duration_ms: Option<u64>| SavedSessionState {
        position_ms,
        duration_ms,
        ..Default::default()
    };

    assert_eq!(
        resume_position_ms(&saved(Some(20_000), Some(60_000)), &item),
        Some(20_000)
    );
    assert_eq!(
        resume_position_ms(&saved(Some(75_000), Some(60_000)), &item),
        Some(59_500)
    );
    // The duration of the saved session wins; the queue item's is the fallback.
    assert_eq!(
        resume_position_ms(&saved(Some(75_000), None), &item),
        Some(59_500)
    );
    assert_eq!(
        resume_position_ms(&saved(Some(0), Some(60_000)), &item),
        None
    );
    assert_eq!(resume_position_ms(&saved(None, Some(60_000)), &item), None);
}

#[test]
fn restored_track_reports_its_length_before_the_first_play() {
    let dir = temp_test_dir("session_length");
    let rt = tokio::runtime::Runtime::new().expect("tokio runtime");
    let db = rt
        .block_on(Database::open(&dir.join("lib.db")))
        .expect("open db");
    let wav = fixture_path("test_sine_440hz.wav");
    let session = SavedSessionState {
        version: Some(2),
        uri: Some(wav.to_str().unwrap().to_string()),
        duration_ms: Some(1000),
        position_ms: Some(450),
        is_demo: Some(false),
        ..Default::default()
    };
    let mut settings = HashMap::new();
    settings.insert(RESTORE_SESSION_SETTING.to_string(), "true".to_string());
    settings.insert(
        SESSION_SETTING_KEY.to_string(),
        serde_json::to_string(&session).unwrap(),
    );

    let engine = AudioEngine::new().expect("engine init");
    rt.block_on(restore_startup_state(&db, &engine, &settings, None, None));
    engine.preload_current().expect("load the restored track");

    // The seek bar needs a length to place the restored position.
    let snap = engine.status_snapshot();
    assert_eq!(snap.state, PlaybackState::Stopped);
    assert_eq!(status_duration_ms(&snap), Some(1000));

    // A source of unknown length, such as a radio station, keeps none.
    let station = QueueItem {
        duration_ms: 0,
        ..engine.current_item().expect("restored item")
    };
    let empty = AudioEngine::new().expect("engine init");
    empty.set_active_item(station);
    assert_eq!(status_duration_ms(&empty.status_snapshot()), None);

    let _ = engine.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_saved_compressor_and_saturator_are_restored_at_startup() {
    gst::init().expect("gst init");
    let engine = AudioEngine::new().expect("engine init");
    engine.set_limiter_enabled(false);
    let restore = |json: &str| {
        let settings = HashMap::from([("dynamics_state".to_string(), json.to_string())]);
        apply_startup_audio_settings(&engine, &settings);
        engine.get_dynamics_state()
    };

    let restored = restore(
        r#"{"compressor":{"enabled":true,"threshold_db":-30.0,"ratio":4.0,"soft_knee":true,"makeup_gain_db":1.0},
            "saturator":{"enabled":true,"mode":"Overdrive","drive":2.0,"warmth":0.5,"mix":0.5}}"#,
    );
    assert!(restored.compressor.enabled && restored.saturator.enabled);
    assert_eq!(restored.compressor.threshold_db, -30.0);
    assert!(!restored.limiter.enabled, "the limiter has its own setting");

    assert_eq!(
        restore("broken"),
        restored,
        "an unreadable value changes nothing"
    );
}
