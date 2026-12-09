//! After `close()` the debounced savers must not write anything: a save that fires after the
//! final synchronous one on quit would store the stopped engine (position 0).

use audio_engine::AudioEngine;
use auralune_desktop::commands::playback::RadioRuntimeState;
use auralune_desktop::commands::queue::QueueSaver;
use auralune_desktop::setup::session::{SessionSaver, SESSION_SETTING_KEY};
use domain::queue::QueueItem;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use storage::Database;

const SENTINEL: &str = "sentinel";

fn radio() -> Arc<Mutex<RadioRuntimeState>> {
    Arc::new(Mutex::new(RadioRuntimeState {
        active: None,
        latest_tag: None,
        latest_cover: None,
    }))
}

async fn session_value(db: &Database) -> Option<String> {
    db.get_app_setting(SESSION_SETTING_KEY).await.unwrap()
}

fn wait_for_debounce() {
    std::thread::sleep(Duration::from_millis(500));
}

#[test]
fn session_saver_writes_while_open() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    let db = Arc::new(rt.block_on(Database::new_in_memory()).unwrap());
    let engine = Arc::new(AudioEngine::new().unwrap());
    rt.block_on(db.set_app_setting(SESSION_SETTING_KEY, SENTINEL))
        .unwrap();
    let saver = SessionSaver::spawn(&rt, engine, db.clone(), radio());

    saver.request_save();
    wait_for_debounce();

    assert_ne!(
        rt.block_on(session_value(&db)).as_deref(),
        Some(SENTINEL),
        "an open saver overwrites the stored session"
    );
}

#[test]
fn session_saver_is_a_no_op_after_close() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    let db = Arc::new(rt.block_on(Database::new_in_memory()).unwrap());
    let engine = Arc::new(AudioEngine::new().unwrap());
    rt.block_on(db.set_app_setting(SESSION_SETTING_KEY, SENTINEL))
        .unwrap();
    let saver = SessionSaver::spawn(&rt, engine, db.clone(), radio());

    saver.request_save(); // pending when the app quits
    rt.block_on(saver.close());
    saver.request_save();
    saver.request_periodic_save();
    wait_for_debounce();

    assert_eq!(
        rt.block_on(session_value(&db)).as_deref(),
        Some(SENTINEL),
        "nothing is written after close"
    );
}

#[test]
fn queue_saver_is_a_no_op_after_close() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    let db = Arc::new(rt.block_on(Database::new_in_memory()).unwrap());
    let engine = Arc::new(AudioEngine::new().unwrap());
    engine.restore_queue(
        vec![QueueItem {
            id: "q".into(),
            track_id: None,
            uri: "file:///x.flac".into(),
            title: "X".into(),
            artist: "A".into(),
            album: None,
            duration_ms: 1000,
        }],
        Some(0),
    );
    let saver = QueueSaver::spawn(&rt, engine, db.clone());

    saver.request_save();
    rt.block_on(saver.close());
    saver.request_save();
    saver.request_cursor_save();
    std::thread::sleep(Duration::from_millis(
        QueueSaver::DEBOUNCE.as_millis() as u64 + 300,
    ));

    assert!(
        rt.block_on(db.load_queue_state()).unwrap().is_none(),
        "no queue row is written after close"
    );
}
