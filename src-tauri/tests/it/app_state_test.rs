use auralune_desktop::commands::ui_settings::readable_by_ui;
use auralune_desktop::state::{ProviderRuntime, SettingsCache, run_in_turn};
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[tokio::test]
async fn requests_wait_until_the_providers_are_ready() {
    let providers = Arc::new(ProviderRuntime::new(&HashMap::new(), "data".into()));
    let waiting = tokio::spawn({
        let providers = providers.clone();
        async move { providers.wait_ready().await }
    });
    tokio::time::sleep(Duration::from_millis(30)).await;
    assert!(!waiting.is_finished());

    providers.mark_ready();
    tokio::time::timeout(Duration::from_secs(1), waiting)
        .await
        .expect("the waiting request goes on")
        .expect("no panic");
    // Later requests do not wait at all.
    tokio::time::timeout(Duration::from_millis(100), providers.wait_ready())
        .await
        .expect("ready stays ready");
}

#[test]
fn mirrored_settings_are_on_unless_switched_off() {
    let defaults = SettingsCache::from_settings(&HashMap::new());
    assert!(defaults.close_to_tray.load(Ordering::Relaxed));
    assert!(defaults.autoplay.load(Ordering::Relaxed));
    assert!(defaults.auto_fetch_covers.load(Ordering::Relaxed));
    assert_eq!(*defaults.icon_style.read().unwrap(), "lineout");

    let saved = SettingsCache::from_settings(&HashMap::from([
        ("close_to_tray".to_string(), "false".to_string()),
        ("auto_fetch_covers_bg".to_string(), "false".to_string()),
        ("app_icon_style".to_string(), "classic".to_string()),
    ]));
    assert!(!saved.close_to_tray.load(Ordering::Relaxed));
    assert!(!saved.auto_fetch_covers.load(Ordering::Relaxed));
    assert!(saved.listening_history.load(Ordering::Relaxed));
    assert_eq!(*saved.icon_style.read().unwrap(), "classic");
}

#[test]
fn the_settings_sent_to_the_ui_hold_no_provider_sign_ins() {
    let stored = [
        ("app_language", "pl"),
        ("lastfm_session_key", "scrobbling"),
        ("youtube_stream_quality", "balanced"),
        ("jellyfin_access_token", "old-token"),
        ("jellyfin_server_url", "http://192.168.1.50:8096"),
        ("library.scanRoots", "[]"),
    ]
    .map(|(key, value)| (key.to_string(), value.to_string()));

    let sent = readable_by_ui(HashMap::from(stored));

    assert_eq!(sent.len(), 3, "{sent:?}");
    assert_eq!(sent["app_language"], "pl");
    assert_eq!(sent["lastfm_session_key"], "scrobbling");
    assert_eq!(sent["youtube_stream_quality"], "balanced");
}

#[tokio::test]
async fn jobs_run_one_at_a_time_in_the_order_they_asked() {
    let turn = tokio::sync::Mutex::new(());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let job = |number: u32, took: Duration| {
        let seen = seen.clone();
        move || {
            std::thread::sleep(took);
            seen.lock().unwrap().push(number);
        }
    };

    let (first, second) = tokio::join!(
        run_in_turn(&turn, job(1, Duration::from_millis(50))),
        run_in_turn(&turn, job(2, Duration::ZERO)),
    );

    first.expect("no panic");
    second.expect("no panic");
    assert_eq!(*seen.lock().unwrap(), [1, 2]);
}

#[tokio::test]
async fn a_job_that_panics_does_not_block_the_next() {
    let turn = tokio::sync::Mutex::new(());

    let (failed, next) = tokio::join!(
        run_in_turn(&turn, || panic!("broken job")),
        run_in_turn(&turn, || 7),
    );

    assert!(failed.expect_err("the panic is reported").is_panic());
    assert_eq!(next.expect("the next job runs"), 7);
}
